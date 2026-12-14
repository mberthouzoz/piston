<?php
// Configuration of the trial container: everything comes from the variables of docker-compose.yml. For going
// live, use config.example.php.

return [
    'base' => [
        'dsn' => sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', getenv('PISTON_DB_HOTE') ?: 'mariadb', getenv('PISTON_DB_NOM') ?: 'piston'),
        'utilisateur' => getenv('PISTON_DB_UTILISATEUR') ?: 'piston',
        'mot_de_passe' => getenv('PISTON_DB_MOT_DE_PASSE') ?: '',
    ],
    'secret' => getenv('PISTON_SECRET') ?: '',
    // Several origins separated by commas. Example values to try the Terms and Privacy pages.
    'exploitant' => ['nom' => 'Exploitant de démonstration', 'contact' => 'contact@exemple.test', 'hebergement' => 'Docker sur ton ordinateur'],
    'origine' => array_map('trim', explode(',', getenv('PISTON_ORIGINE') ?: 'http://localhost:8790')),
    'cookie_securise' => getenv('PISTON_COOKIE_SECURISE') === '1',
    // Locally, all requests (browser, trial scripts) come from the same IP: generous limits on what is counted
    // per IP. Those per username and per account stay the same as in production.
    'limites' => [
        'derivation' => [1000, 900],
        'creation' => [500, 3600],
        'creation-totale' => [2000, 86400],
        'connexion-ip' => [1000, 900],
        'recuperation-ip' => [500, 3600],
    ],
];
