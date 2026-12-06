"""One-off production deployment of the verified release with private rollback."""
from contextlib import contextmanager
from ftplib import FTP_TLS, error_perm
from hashlib import sha256
from pathlib import Path, PurePosixPath
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import json
import os
import re
import ssl
import time

from upload import deploy

SITE = "https://intrawallet.nova-studios.ch"
ESSENTIAL = {"index.html", "sw.js", ".htaccess", "market.php", "manifest.webmanifest"}
MAX_FILE = 12 * 1024 * 1024

def public(path):
    with urlopen(Request(SITE + "/" + path, headers={"Cache-Control": "no-cache"}), timeout=15) as response:
        content = response.read(MAX_FILE + 1)
        if len(content) > MAX_FILE:
            raise RuntimeError("Réponse du site trop volumineuse.")
        return content, response.headers

def assert_previous(index, worker):
    if public("index.html")[0] != index or public("sw.js")[0] != worker:
        raise RuntimeError("Les fichiers servis ne correspondent pas à la version précédente.")

@contextmanager
def ftp_connection():
    host = os.environ["INFOMANIAK_HOST"]
    login = os.environ["INFOMANIAK_USER"]
    password = os.environ["INFOMANIAK_FTP_PASSWORD"]
    destination = os.environ["INFOMANIAK_WEB_ROOT"]
    if not all((host, login, password, destination)) or ".." in PurePosixPath(destination).parts or any(
        item in destination for item in ("\r", "\n", "\\")
    ):
        raise ValueError("Configuration de déploiement invalide.")
    with FTP_TLS(context=ssl.create_default_context(), timeout=30) as ftp:
        ftp.connect(host, 21)
        ftp.login(login, password)
        ftp.prot_p()
        ftp.set_pasv(True)
        ftp.cwd(destination)
        yield ftp, ftp.pwd()

def snapshot(ftp, root, source, backup):
    saved = set()
    for candidate in sorted(source.rglob("*")):
        if not candidate.is_file():
            continue
        relative = candidate.relative_to(source)
        dest = backup / relative
        dest.parent.mkdir(parents=True, exist_ok=True)
        ftp.cwd(root)
        try:
            for segment in relative.parts[:-1]:
                ftp.cwd(segment)
            with dest.open("wb") as output:
                def take(chunk):
                    if output.tell() + len(chunk) > MAX_FILE:
                        raise RuntimeError("Un fichier à sauvegarder dépasse la limite.")
                    output.write(chunk)
                ftp.retrbinary("RETR " + relative.name, take)
        except error_perm as err:
            dest.unlink(missing_ok=True)
            if not str(err).startswith("550") or relative.as_posix() in ESSENTIAL:
                raise
        else:
            saved.add(relative.as_posix())
    if not ESSENTIAL <= saved:
        raise RuntimeError("Sauvegarde des fichiers indispensables incomplète.")
    return saved

def restore(ftp, root, backup, saved):
    ordered = sorted(saved, key=lambda path: (path in {"index.html", "sw.js"}, path == "sw.js", path))
    for name in ordered:
        relative = PurePosixPath(name)
        ftp.cwd(root)
        for segment in relative.parts[:-1]:
            ftp.cwd(segment)
        temporary = relative.name + ".intrawallet-restore"
        with (backup / name).open("rb") as stream:
            ftp.storbinary("STOR " + temporary, stream)
        ftp.rename(temporary, relative.name)
    if "market-rate-limit.php" not in saved:
        ftp.cwd(root)
        try:
            ftp.delete("market-rate-limit.php")
        except error_perm as err:
            if not str(err).startswith("550"):
                raise

def verify(source):
    index, headers = public("index.html")
    if index != (source / "index.html").read_bytes() or b'http-equiv="Content-Security-Policy"' not in index:
        raise RuntimeError("Le nouveau HTML sécurisé n’est pas servi.")
    if headers.get("X-Frame-Options", "").upper() != "DENY":
        raise RuntimeError("La protection Apache contre l’encadrement n’est pas visible.")
    if public("sw.js")[0] != (source / "sw.js").read_bytes():
        raise RuntimeError("Le nouveau service worker n’est pas servi.")
    assets = {match.decode() for match in re.findall(rb'(?:src|href)="(?:/|\./)?(assets/[^"?#]+\.(?:js|css))"', index)}
    if not assets or not any(path.endswith(".js") for path in assets):
        raise RuntimeError("Le point d’entrée du nouveau site est introuvable.")
    for path in sorted(assets):
        if public(path)[0] != (source / path).read_bytes():
            raise RuntimeError("Une ressource de la nouvelle application n’est pas servie.")
    try:
        public("market/eodhd/eod/LLY.US")
    except HTTPError as err:
        if err.code != 400:
            raise
    else:
        raise RuntimeError("La validation du relais n’est pas active.")
    for path in ("market/tradegate/vusa", "market/xetra/nqse"):
        try:
            value = json.loads(public(path)[0])
            if path.endswith("vusa") and float(value.get("price", 0)) > 0:
                print("Relais de cotation VUSA vérifié sur HTTPS.", flush=True)
                return
            if path.endswith("nqse") and value.get("isin") == "IE00BYVQ9F29" and value.get("mic") == "XETR":
                print("Relais de cotation NQSE vérifié sur HTTPS.", flush=True)
                return
        except (OSError, ValueError, TypeError):
            continue
    raise RuntimeError("Aucun des deux contrôles de cotation ne répond correctement.")

def main():
    source = Path("dist")
    for path, variable in (("index.html", "PREVIOUS_INDEX_SHA256"), ("sw.js", "PREVIOUS_SW_SHA256")):
        if sha256(public(path)[0]).hexdigest() != os.environ[variable]:
            raise RuntimeError("La production a changé depuis la préparation. Aucun fichier envoyé.")
    with TemporaryDirectory(prefix="intrawallet-rollback-", dir=os.environ.get("RUNNER_TEMP")) as temp:
        backup = Path(temp)
        with ftp_connection() as (ftp, root):
            saved = snapshot(ftp, root, source, backup)
            index = (backup / "index.html").read_bytes()
            worker = (backup / "sw.js").read_bytes()
            assert_previous(index, worker)
        try:
            with ftp_connection() as (ftp, root):
                deploy(ftp, source, root)
            for attempt in range(3):
                try:
                    verify(source)
                    print("Version 1.1.2 et contrôles publics validés.", flush=True)
                    return
                except (OSError, ValueError, RuntimeError):
                    if attempt == 2:
                        raise
                    time.sleep(3)
        except Exception as error:
            try:
                with ftp_connection() as (ftp, root):
                    restore(ftp, root, backup, saved)
                assert_previous(index, worker)
            except Exception as rollback_error:
                raise RuntimeError("Le contrôle de retour arrière a échoué. Inspecter la production.") from rollback_error
            raise RuntimeError("Vérification en échec. Version précédente restaurée et vérifiée.") from error

if __name__ == "__main__":
    main()
