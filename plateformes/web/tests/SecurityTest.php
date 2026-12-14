<?php

declare(strict_types=1);

use Piston\Database;
use Piston\Config;

return [
    'sans en-tête X-Piston : 403 (CSRF)' => function (): void {
        $b = new TestBench();
        assert_same(403, $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'], ['x-piston' => ''])->status);
    },

    'autre origine : 403, même origine : accepté' => function (): void {
        $b = new TestBench();
        assert_same(403, $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'], ['origin' => 'https://evil.com'])->status);
        assert_same(200, $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'], ['origin' => 'https://piston.test'])->status);
    },

    'plusieurs origines permises' => function (): void {
        $b = new TestBench(['origine' => ['http://localhost:8790', 'http://127.0.0.1:8790']]);
        foreach (['http://localhost:8790', 'http://127.0.0.1:8790'] as $o) {
            assert_same(200, $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'], ['origin' => $o])->status, $o);
        }
        assert_same(403, $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'], ['origin' => 'http://localhost:9999'])->status);
    },

    'corps non JSON : 415 ; JSON mal formé ou liste : 400' => function (): void {
        $b = new TestBench();
        assert_same(415, $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'], ['content-type' => 'text/plain'])->status);
        $request = static fn (string $body) => $b->api->handle(new Piston\Request('POST', '/api/derivation', ['x-piston' => '1', 'content-type' => 'application/json'], [], $body, '1.2.3.4'));
        assert_same(400, $request('{pas du json')->status);
        assert_same(400, $request('["ami.test"]')->status);
    },

    'exploitant : public, sans session, seulement les trois champs de la configuration' => function (): void {
        $b = new TestBench(['exploitant' => ['nom' => 'Association Exemple', 'contact' => 'contact@exemple.ch', 'hebergement' => 'Hébergeur, Suisse', 'autre' => 'x']]);
        $response = $b->call('GET', '/api/exploitant');
        assert_same(200, $response->status);
        assert_same(['nom' => 'Association Exemple', 'contact' => 'contact@exemple.ch', 'hebergement' => 'Hébergeur, Suisse'], $response->body);
        assert_same(['nom' => '', 'contact' => '', 'hebergement' => ''], (new TestBench())->call('GET', '/api/exploitant')->body);
    },

    'route inconnue : 404 ; hors /api : 404' => function (): void {
        $b = new TestBench();
        assert_same(404, $b->call('GET', '/api/inconnue')->status);
        assert_same(404, $b->call('GET', '/config.php')->status);
    },

    'une erreur interne ne dit rien de la requête' => function (): void {
        $b = new TestBench();
        $b->create();
        $b->pdo->exec('DROP TABLE coffres');
        $journal = ini_set('error_log', tempnam(sys_get_temp_dir(), 'piston'));
        $response = $b->call('GET', '/api/coffre');
        ini_set('error_log', (string) $journal);
        assert_same([500, ['erreur' => 'interne']], [$response->status, $response->body]);
    },

    'cookie sans Secure en développement http' => function (): void {
        $b = new TestBench(['cookie_securise' => false]);
        $b->create();
        assert_true(isset($b->cookies['piston_session']));
        assert_same(200, $b->call('GET', '/api/compte')->status);
    },

    'limites réglables : une limite relevée remplace la valeur par défaut, les autres restent' => function (): void {
        $b = new TestBench(['limites' => ['creation' => [2, 3600]]]);
        assert_same(201, $b->call('POST', '/api/comptes', ['identifiant' => 'un.compte'] + TestBench::keys())->status);
        assert_same(201, $b->call('POST', '/api/comptes', ['identifiant' => 'deux.compte'] + TestBench::keys())->status);
        $response = $b->call('POST', '/api/comptes', ['identifiant' => 'trois.compte'] + TestBench::keys());
        assert_same(429, $response->status);
        assert_true(is_int($response->body['reessayer_dans']) && $response->body['reessayer_dans'] > 0, 'délai rendu au navigateur');
        assert_same([10, 900], $b->config->get('limites')['connexion-id'], 'les autres limites gardent leur défaut');
    },

    'configuration Docker : limites larges par IP, pas par pseudonyme' => function (): void {
        putenv('PISTON_SECRET=' . str_repeat('d', 40));
        $c = new Config(require __DIR__ . '/../docker/config.docker.php');
        putenv('PISTON_SECRET');
        assert_same([500, 3600], $c->get('limites')['creation']);
        assert_same([10, 900], $c->get('limites')['connexion-id']);
    },

    'configuration : secret obligatoire' => function (): void {
        try {
            new Config(['secret' => 'court']);
            throw new TestFailure('secret court accepté');
        } catch (InvalidArgumentException) {
        }
    },

    'configuration : la liste des hôtes du relais se remplace, ne s\'ajoute pas' => function (): void {
        $c = new Config(['secret' => str_repeat('s', 40), 'relais' => ['hotes' => ['www.jobup.ch']]]);
        assert_same(['www.jobup.ch'], $c->get('relais')['hotes']);
        assert_same(15, $c->get('relais')['delai'], 'les autres réglages du relais restent');
    },

    'schéma : traduction SQLite sans ENGINE ni AUTO_INCREMENT' => function (): void {
        $sql = Database::toSqlite((string) file_get_contents(__DIR__ . '/../sql/schema.sql'));
        assert_true(!str_contains($sql, 'ENGINE') && !str_contains($sql, 'AUTO_INCREMENT'));
    },
];
