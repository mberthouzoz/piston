<?php

declare(strict_types=1);

use Piston\Accounts;
use Piston\RateLimiter;
use Piston\Relay;
use Piston\Request;

/** The fixes of the security audit. */
return [
    'le transport par défaut du relais existe' => function (): void {
        $relay = new Relay(test_config());
        $transport = (new ReflectionProperty($relay, 'transport'))->getValue($relay);
        assert_true(method_exists($transport[0], $transport[1]), 'méthode de transport introuvable');
    },

    'POST relayé seulement vers les routes de recherche, même après redirection' => function (): void {
        $b = new TestBench();
        $b->create();
        foreach ([
            'https://demo.recruitee.com/api/offers/x/candidates',
            'https://www.job-room.ch/jobadservice/api/jobAdvertisements',
            'https://www.jobup.ch/jobadservice/api/jobAdvertisements/_search',
        ] as $url) {
            assert_same(403, $b->call('POST', '/api/relais', ['methode' => 'POST', 'url' => $url, 'json' => ['a' => 1]])->status, $url);
        }
        assert_same([], $b->calls, 'aucune requête partie');
        $b->relayResponses = [['statut' => 307, 'entetes' => ['location' => '/autre'], 'corps' => '']];
        $search = 'https://www.job-room.ch/jobadservice/api/jobAdvertisements/_search';
        assert_same(403, $b->call('POST', '/api/relais', ['methode' => 'POST', 'url' => $search, 'json' => ['a' => 1]])->status);
        assert_same(1, count($b->calls), 'la redirection n’est pas suivie');
    },

    'pseudonyme inconnu : empreinte factice au même coût, sans calcul préalable' => function (): void {
        $config = test_config();
        $accounts = new Accounts(test_database(), $config);
        $decoy = (new ReflectionMethod($accounts, 'decoy'))->invoke($accounts);
        assert_same('argon2id', password_get_info($decoy)['algoName']);
        assert_true(!password_needs_rehash($decoy, PASSWORD_ARGON2ID, (array) $config->get('hachage')), 'même coût qu’un vrai compte');
        assert_true(!password_verify('', $decoy));
    },

    'en IPv6, les limites comptent le réseau /64' => function (): void {
        assert_same('2001:db8:1:2::/64', RateLimiter::network('2001:db8:1:2:aaaa::1'));
        assert_same(RateLimiter::network('2001:db8:1:2::1'), RateLimiter::network('2001:db8:1:2:ffff:ffff:ffff:ffff'));
        assert_same('203.0.113.7', RateLimiter::network('203.0.113.7'));
        assert_same('203.0.113.7', RateLimiter::network('::ffff:203.0.113.7'));
        assert_same('', RateLimiter::network(''));
    },

    'derrière un proxy : l’adresse ajoutée par le proxy, pas celle écrite par le client' => function (): void {
        $server = $_SERVER;
        $_SERVER = ['HTTP_X_FORWARDED_FOR' => '1.2.3.4, 203.0.113.9', 'REMOTE_ADDR' => '10.0.0.1', 'REQUEST_METHOD' => 'GET', 'REQUEST_URI' => '/api/session'];
        try {
            assert_same('203.0.113.9', Request::fromGlobals(test_config(['ip_depuis_entete' => 'x-forwarded-for']))->ip);
        } finally {
            $_SERVER = $server;
        }
    },

    'les essais d’un tiers ne bloquent pas la personne ; le total par pseudonyme reste borné' => function (): void {
        $b = new TestBench(['limites' => ['connexion-id-total' => [15, 900]]]);
        $keys = $b->create();
        $own = $b->ip;
        $b->ip = '198.51.100.66';
        $wrong = ['identifiant' => 'ami.test', 'acces' => TestBench::keys()['acces']];
        for ($i = 0; $i < 11; $i++) {
            $last = $b->call('POST', '/api/session', $wrong)->status;
        }
        assert_same(429, $last, 'le tiers est freiné');
        $b->ip = $own;
        assert_same(200, $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => $keys['acces']])->status);
        foreach (['198.51.100.1', '198.51.100.2', '198.51.100.3', '198.51.100.4', '198.51.100.5'] as $b->ip) {
            $last = $b->call('POST', '/api/session', $wrong)->status;
        }
        assert_same(429, $last, 'plafond toutes adresses confondues');
    },

    'inscriptions : plafond de comptes et plafond quotidien' => function (): void {
        $b = new TestBench(['comptes_max' => 1]);
        $b->create();
        $response = $b->call('POST', '/api/comptes', ['identifiant' => 'autre.test'] + TestBench::keys());
        assert_same([503, 'inscriptions_fermees'], [$response->status, $response->body['erreur']]);

        $b = new TestBench(['limites' => ['creation-totale' => [1, 86400]]]);
        $b->create();
        $b->ip = '198.51.100.1';
        assert_same(429, $b->call('POST', '/api/comptes', ['identifiant' => 'autre.test'] + TestBench::keys())->status);
    },
];
