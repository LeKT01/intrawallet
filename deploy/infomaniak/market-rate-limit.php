<?php
declare(strict_types=1);

// A fixed-size, per-site state file, outside the document root.
// Never use forwarded IP headers without a trusted proxy configuration.
function marketRateLimit(string $stateDir, string $remoteAddress, int $now): int {
    if (!is_dir($stateDir) && !@mkdir($stateDir, 0700) && !is_dir($stateDir)) {
        throw new RuntimeException('Rate limiter storage unavailable.');
    }
    $mode = fileperms($stateDir);
    if (is_link($stateDir) || $mode === false || ($mode & 0077) !== 0) {
        throw new RuntimeException('Rate limiter storage must be private.');
    }
    $lock = @fopen($stateDir . '/lock', 'c');
    if ($lock === false) throw new RuntimeException('Rate limiter lock unavailable.');
    try {
        if (!flock($lock, LOCK_EX)) throw new RuntimeException('Unable to lock rate limiter.');
        $stateFile = $stateDir . '/state.json';
        $raw = is_file($stateFile) ? file_get_contents($stateFile, false, null, 0, 100000) : null;
        if ($raw === false) throw new RuntimeException('Unable to read rate limit.');
        $state = $raw === null ? [] : json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
        $minute = intdiv($now, 60);
        if (($state['minute'] ?? null) !== $minute) $state = ['minute' => $minute, 'total' => 0, 'clients' => []];
        $ip = inet_pton($remoteAddress !== '' ? $remoteAddress : '0.0.0.0');
        // Group IPv6 addresses by /64 to avoid penalizing normal address rotation.
        $bucket = hash('sha256', $ip === false ? '' : substr($ip, 0, strlen($ip) === 16 ? 8 : 4));
        $used = $state['clients'][$bucket] ?? 0;
        if ($used >= 180 || $state['total'] >= 600) return 60 - $now % 60;
        $state['clients'][$bucket] = $used + 1;
        $state['total']++;
        $json = json_encode($state, JSON_THROW_ON_ERROR);
        $temporary = $stateDir . '/state.tmp';
        if (file_put_contents($temporary, $json) !== strlen($json) || !rename($temporary, $stateFile)) {
            throw new RuntimeException('Unable to persist rate limit.');
        }
        return 0;
    } finally {
        fclose($lock);
    }
}
