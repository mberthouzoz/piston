<?php

declare(strict_types=1);

use Piston\ApiError;
use Piston\Relay;

return [
    'relaie une recherche Job-Room (POST JSON) et rend x-total-count' => function (): void {
        $b = new TestBench();
        $b->create();
        $b->relayResponses[] = ['statut' => 200, 'entetes' => ['content-type' => 'application/json', 'x-total-count' => '3', 'set-cookie' => 'suivi=1'], 'corps' => '[]'];
        $url = 'https://www.job-room.ch/jobadservice/api/jobAdvertisements/_search?page=0&size=50';
        $response = $b->call('POST', '/api/relais', ['methode' => 'POST', 'url' => $url, 'json' => ['keywords' => ['chef'], 'cantonCodes' => ['VD']]]);
        assert_same(200, $response->status);
        assert_same(['statut' => 200, 'entetes' => ['content-type' => 'application/json', 'x-total-count' => '3'], 'corps' => '[]'], $response->body, 'aucun cookie du site ne revient');
        [$m, $u, $c, $e, $ip] = $b->calls[0];
        assert_same(['POST', $url, '198.51.100.10'], [$m, $u, $ip]);
        assert_same('{"keywords":["chef"],"cantonCodes":["VD"]}', $c);
        assert_same(['Accept', 'Content-Type'], array_keys($e), 'ni cookie ni en-tête de la personne transmis');
    },

    'hôtes permis : exacts et sous-domaines déclarés seulement' => function (): void {
        $r = new Relay(test_config());
        foreach (['www.jobup.ch', 'acme.recruitee.com', 'acme.wd3.myworkdayjobs.com'] as $h) {
            assert_true($r->isAllowedHost($h), $h);
        }
        foreach (['jobup.ch', 'recruitee.com', 'evil.com', 'www.jobup.ch.evil.com', 'evilrecruitee.com', '127.0.0.1', '[::1]', 'localhost', ''] as $h) {
            assert_true(!$r->isAllowedHost($h), $h);
        }
    },

    'adresses refusées : http, port, identifiants, hôte non permis' => function (): void {
        $b = new TestBench();
        $b->create();
        foreach ([
            'http://www.jobup.ch/', 'https://www.jobup.ch:8443/', 'https://user:pw@www.jobup.ch/',
            'https://evil.com/', 'file:///etc/passwd', 'https://169.254.169.254/latest/meta-data', 'gopher://www.jobup.ch',
        ] as $url) {
            assert_same(403, $b->call('POST', '/api/relais', ['url' => $url])->status, $url);
        }
        assert_same([], $b->calls, 'aucune requête partie');
    },

    'hôte permis mais résolu en adresse privée : refusé' => function (): void {
        foreach (['10.0.0.5', '127.0.0.1', '192.168.1.1', '169.254.169.254', '::1'] as $ip) {
            $r = new Relay(test_config(), null, static fn (): array => [$ip]);
            try {
                $r->checkAddress('https://www.jobup.ch/');
                throw new TestFailure("$ip acceptée");
            } catch (ApiError $e) {
                assert_same('hote_injoignable', $e->key, $ip);
            }
        }
    },

    'redirection suivie vers un hôte permis, refusée ailleurs' => function (): void {
        $b = new TestBench();
        $b->create();
        $b->relayResponses = [
            ['statut' => 301, 'entetes' => ['location' => '/fr/emplois/'], 'corps' => ''],
            ['statut' => 200, 'entetes' => ['content-type' => 'text/html'], 'corps' => '<p>ok</p>'],
        ];
        $response = $b->call('POST', '/api/relais', ['url' => 'https://www.jobup.ch/emplois']);
        assert_same('<p>ok</p>', $response->body['corps']);
        assert_same('https://www.jobup.ch/fr/emplois/', $b->calls[1][1]);
        $b->relayResponses = [['statut' => 302, 'entetes' => ['location' => 'https://evil.com/'], 'corps' => '']];
        assert_same(403, $b->call('POST', '/api/relais', ['url' => 'https://www.jobup.ch/x'])->status);
    },

    'trop de redirections : 502' => function (): void {
        $b = new TestBench();
        $b->create();
        $b->relayResponses = array_fill(0, 5, ['statut' => 302, 'entetes' => ['location' => '/boucle'], 'corps' => '']);
        assert_same(502, $b->call('POST', '/api/relais', ['url' => 'https://www.jobup.ch/boucle'])->status);
    },

    'méthodes et corps contrôlés' => function (): void {
        $b = new TestBench();
        $b->create();
        assert_same(400, $b->call('POST', '/api/relais', ['methode' => 'DELETE', 'url' => 'https://www.jobup.ch/'])->status);
        assert_same(400, $b->call('POST', '/api/relais', ['methode' => 'GET', 'url' => 'https://www.jobup.ch/', 'json' => ['a' => 1]])->status);
        $huge = (new TestBench(['relais' => ['corps_max' => 10]]));
        $huge->create();
        assert_same(413, $huge->call('POST', '/api/relais', ['methode' => 'POST', 'url' => 'https://www.jobup.ch/', 'json' => ['a' => str_repeat('x', 20)]])->status);
    },

    'relais réservé aux comptes connectés' => function (): void {
        $b = new TestBench();
        assert_same(401, $b->call('POST', '/api/relais', ['url' => 'https://www.jobup.ch/'])->status);
    },

    'adresse relative résolue' => function (): void {
        assert_same('https://a.ch/x/y', Relay::absoluteUrl('https://a.ch/x/z', 'y'));
        assert_same('https://a.ch/y', Relay::absoluteUrl('https://a.ch/x/z', '/y'));
        assert_same('https://b.ch/y', Relay::absoluteUrl('https://a.ch/x', '//b.ch/y'));
    },
];
