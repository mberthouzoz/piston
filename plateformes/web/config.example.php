<?php
// Copy to `config.php` (same folder, outside `public/`) and fill in. Never commit config.php.

return [
    'base' => [
        'dsn' => 'mysql:host=localhost;dbname=piston;charset=utf8mb4',
        'utilisateur' => 'piston',
        'mot_de_passe' => '',
    ],
    // 64 random characters: openssl rand -hex 32. Changing it invalidates the current rate limits and changes
    // the decoy parameters of unknown usernames, nothing else.
    'secret' => '',
    // The public address of the site, without a trailing slash (compared with the Origin header).
    'origine' => 'https://piston.exemple.ch',
    // Who operates this site: shown on the Terms and Privacy pages (required by the Swiss FADP and the GDPR).
    // Contact: an e-mail address or a form; hosting: the host and the country.
    'exploitant' => [
        'nom' => '',
        'contact' => '',
        'hebergement' => '',
    ],
    // false only for local development over http://
    'cookie_securise' => true,
    // Behind a trusted proxy only: the header carrying the visitor's IP (its last value, added by the proxy).
    'ip_depuis_entete' => null,
    // An account with no sign-in for this many months is deleted (tools/purge.php).
    'inactivite_mois' => 12,
    // Sign-up closes beyond this many accounts (6 MB of vault each at most).
    'comptes_max' => 2000,
    // Anti-abuse limits, to be raised only if needed (see server/Config.php), for example:
    //   'limites' => ['creation' => [20, 3600]],
    // Add here the career page hosts to relay; the list replaces the default one (see server/Config.php).
    //   'relais' => ['hotes' => ['www.job-room.ch', /* … */]],
];
