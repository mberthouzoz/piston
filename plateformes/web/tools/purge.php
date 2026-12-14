<?php
// Daily task (the host's cron): php tools/purge.php Deletes inactive accounts, expired sessions and rate
// counters older than one day.

declare(strict_types=1);

require __DIR__ . '/../server/bootstrap.php';

use Piston\Database;
use Piston\Accounts;
use Piston\Config;
use Piston\RateLimiter;
use Piston\Sessions;

if (PHP_SAPI !== 'cli') {
    exit(1);
}
$config = Config::load(getenv('PISTON_CONFIG') ?: __DIR__ . '/../config.php');
$pdo = Database::open($config->get('base'));
printf(
    "Comptes inactifs effacés : %d · sessions : %d · compteurs : %d\n",
    (new Accounts($pdo, $config))->purgeInactive(),
    (new Sessions($pdo, $config))->purge(),
    (new RateLimiter($pdo, $config))->purge(),
);
