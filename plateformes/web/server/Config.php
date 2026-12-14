<?php

declare(strict_types=1);

namespace Piston;

/** The installation's configuration (`config.php`, outside the public folder), with its defaults. */
final class Config
{
    private const DEFAULTS = [
        'base' => ['dsn' => '', 'utilisateur' => null, 'mot_de_passe' => null],
        'secret' => '',
        'origine' => '',
        // Who operates this installation (Terms and Privacy pages): public, nothing about a registered person.
        'exploitant' => ['nom' => '', 'contact' => '', 'hebergement' => ''],
        'cookie_securise' => true,
        'ip_depuis_entete' => null,
        'inactivite_mois' => 12,
        'coffre_taille_max' => 6_000_000,
        // Beyond this many accounts, sign-up is closed: it bounds the disk space the vaults can take.
        'comptes_max' => 2_000,
        'session_duree' => 43_200,
        'session_recuperation_duree' => 900,
        'hachage' => ['memory_cost' => 19_456, 'time_cost' => 2, 'threads' => 1],
        'derivation_par_defaut' => ['algo' => 'PBKDF2-SHA256', 'iterations' => 600_000],
        // Anti-abuse limits: [count, window in seconds], per hashed IP, username or account. Behind the same IP
        // (family, school, company network), several people share the limit.
        'limites' => [
            'derivation' => [60, 900],
            'creation' => [10, 3600],
            'creation-totale' => [200, 86400],    // the whole installation
            'connexion-ip' => [30, 900],
            'connexion-id' => [10, 900],          // per username and network
            'connexion-id-total' => [50, 900],    // per username, all networks
            'recuperation-ip' => [10, 3600],
            'recuperation-id' => [5, 3600],
            'recuperation-id-total' => [25, 3600],
            'coffre' => [240, 3600],
            'relais' => [600, 3600],
            'confirmation' => [10, 900],
        ],
        'relais' => [
            'hotes' => [
                'www.job-room.ch',
                'www.jobup.ch',
                'www.jobs.ch',
                'boards-api.greenhouse.io',
                'api.lever.co',
                'api.eu.lever.co',
                'api.smartrecruiters.com',
                'jobs.smartrecruiters.com',
                'ats.johdisuite.ch',
                '*.recruitee.com',
                '*.jobs.personio.de',
                '*.jobs.personio.com',
                '*.myworkdayjobs.com',
            ],
            // The only routes a POST may go to (« host/path », exactly).
            'post' => ['www.job-room.ch/jobadservice/api/jobAdvertisements/_search'],
            'delai' => 15,
            'taille_max' => 3_000_000,
            'corps_max' => 65_536,
        ],
    ];

    /** @var array<string, mixed> */
    private array $values;

    /** @param array<string, mixed> $values */
    public function __construct(array $values)
    {
        $this->values = self::merge(self::DEFAULTS, $values);
        if (strlen((string) $this->values['secret']) < 32) {
            throw new \InvalidArgumentException('config.php : « secret » doit faire au moins 32 caractères (openssl rand -hex 32).');
        }
    }

    public static function load(string $file): self
    {
        if (!is_file($file)) {
            throw new \RuntimeException('Configuration introuvable : copier config.example.php en config.php.');
        }
        return new self(require $file);
    }

    public function get(string $key): mixed
    {
        return $this->values[$key] ?? null;
    }

    /**
     * Lists (relay hosts and routes) are replaced; associative arrays are merged.
     * @param array<string, mixed> $base
     * @param array<string, mixed> $addition
     * @return array<string, mixed>
     */
    private static function merge(array $base, array $addition): array
    {
        foreach ($addition as $key => $value) {
            if (is_array($value) && isset($base[$key]) && is_array($base[$key]) && !array_is_list($value)) {
                $base[$key] = self::merge($base[$key], $value);
            } else {
                $base[$key] = $value;
            }
        }
        return $base;
    }
}
