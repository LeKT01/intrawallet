<?php
declare(strict_types=1);
require __DIR__ . '/../deploy/infomaniak/market-rate-limit.php';

function expectRate(int $expected, int $actual): void {
    if ($expected !== $actual) throw new RuntimeException("Expected {$expected}, got {$actual}");
}

$dir = sys_get_temp_dir() . '/intrawallet-rate-test-' . bin2hex(random_bytes(12));
try {
    for ($i = 0; $i < 180; $i++) expectRate(0, marketRateLimit($dir, '2001:db8::1', 121));
    expectRate(59, marketRateLimit($dir, '2001:db8::2', 121));
    for ($i = 0; $i < 420; $i++) expectRate(0, marketRateLimit($dir, '192.0.2.' . (1 + $i % 4), 121));
    expectRate(59, marketRateLimit($dir, '192.0.2.10', 121));
    expectRate(0, marketRateLimit($dir, '2001:db8::2', 180));
    echo "Rate limiter checks passed.\n";
} finally {
    foreach (glob($dir . '/*') ?: [] as $file) unlink($file);
    if (is_dir($dir)) rmdir($dir);
}
