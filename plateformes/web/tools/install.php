<?php
// Creates the tables (without erasing anything): php tools/install.php

declare(strict_types=1);

require __DIR__ . '/../server/bootstrap.php';

use Piston\Database;
use Piston\Config;

if (PHP_SAPI !== 'cli') {
    exit(1);
}
$config = Config::load(getenv('PISTON_CONFIG') ?: __DIR__ . '/../config.php');
Database::install(Database::open($config->get('base')), __DIR__ . '/../sql/schema.sql');
echo "Tables prêtes.\n";
