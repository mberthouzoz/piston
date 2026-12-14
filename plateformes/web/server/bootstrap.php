<?php
// Loads the `Piston\…` classes from this folder. No external dependency (no Composer): the server is uploaded
// as is to shared PHP hosting.

declare(strict_types=1);

spl_autoload_register(static function (string $class): void {
    if (!str_starts_with($class, 'Piston\\')) {
        return;
    }
    $file = __DIR__ . '/' . str_replace('\\', '/', substr($class, 7)) . '.php';
    if (is_file($file)) {
        require $file;
    }
});
