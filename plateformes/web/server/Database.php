<?php

declare(strict_types=1);

namespace Piston;

use PDO;

/** Connection to MariaDB (or SQLite for the tests) and installation of the schema. */
final class Database
{
    /** @param array{dsn: string, utilisateur?: ?string, mot_de_passe?: ?string} $c */
    public static function open(array $c): PDO
    {
        $pdo = new PDO($c['dsn'], $c['utilisateur'] ?? null, $c['mot_de_passe'] ?? null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        if (self::isSqlite($pdo)) {
            $pdo->exec('PRAGMA foreign_keys = ON');
        }
        return $pdo;
    }

    public static function isSqlite(PDO $pdo): bool
    {
        return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
    }

    public static function install(PDO $pdo, string $file): void
    {
        $sql = (string) preg_replace('/--[^\n]*/', '', (string) file_get_contents($file));
        if (self::isSqlite($pdo)) {
            $sql = self::toSqlite($sql);
        }
        foreach (explode(';', $sql) as $order) {
            if (trim($order) !== '') {
                $pdo->exec($order);
            }
        }
    }

    /** The MariaDB dialect of schema.sql, reduced to what SQLite understands. */
    public static function toSqlite(string $sql): string
    {
        $sql = str_replace('BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY', 'INTEGER PRIMARY KEY AUTOINCREMENT', $sql);
        return (string) preg_replace('/\)\s*ENGINE=[^;]*;/', ');', $sql);
    }

    public static function isDuplicate(\PDOException $e): bool
    {
        return $e->getCode() === '23000';
    }
}
