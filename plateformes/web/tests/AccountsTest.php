<?php

declare(strict_types=1);

use Piston\Accounts;

return [
    'création : session ouverte, cookie __Host- HttpOnly SameSite=Strict Secure' => function (): void {
        $b = new TestBench();
        $b->create();
        $response = $b->call('GET', '/api/compte');
        assert_same(200, $response->status);
        assert_same(['identifiant' => 'ami.test', 'recuperation' => false], $response->body);
        $b2 = new TestBench();
        $c = $b2->call('POST', '/api/comptes', ['identifiant' => 'x.y.z'] + TestBench::keys())->cookies[0];
        assert_true(str_starts_with($c, '__Host-piston='), $c);
        foreach (['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/'] as $attributes) {
            assert_true(str_contains($c, $attributes), "cookie sans $attributes");
        }
    },

    'le serveur ne garde que l\'essentiel, et jamais la clé d\'accès en clair' => function (): void {
        $b = new TestBench();
        $keys = $b->create('Ami.Test');
        $line = $b->pdo->query('SELECT * FROM comptes')->fetch();
        assert_same(['id', 'identifiant', 'derivation', 'verif', 'verif_recup', 'cle_mdp', 'cle_recup', 'vu_le'], array_keys($line));
        assert_same('ami.test', $line['identifiant'], 'pseudonyme ramené en minuscules');
        assert_true(str_starts_with($line['verif'], '$argon2id$'), 'clé d\'accès hachée en Argon2id');
        assert_true(!str_contains(json_encode($line), $keys['acces']), 'clé d\'accès absente de la base');
        assert_true(!str_contains(json_encode($line), $keys['acces_recup']), 'clé de récupération absente de la base');
        assert_true((bool) preg_match('/^\d{4}-\d{2}-\d{2}$/', $line['vu_le']), 'date seule, sans heure');
    },

    'pseudonyme déjà pris : 409' => function (): void {
        $b = new TestBench();
        $b->create();
        $response = $b->call('POST', '/api/comptes', ['identifiant' => 'AMI.test'] + TestBench::keys());
        assert_same(409, $response->status);
        assert_same('identifiant_pris', $response->body['erreur']);
    },

    'pseudonymes invalides refusés' => function (): void {
        $b = new TestBench();
        foreach (['', 'ab', '-abc', 'a b c', 'é' . 'abc', str_repeat('a', 65), '<script>', '../../etc'] as $id) {
            $response = $b->call('POST', '/api/derivation', ['identifiant' => $id]);
            assert_same(400, $response->status, "pseudonyme « $id »");
        }
    },

    'clés mal formées refusées à la création' => function (): void {
        $b = new TestBench();
        foreach (['acces' => 'court', 'cle_mdp' => str_repeat('a', 300), 'derivation' => ['algo' => 'x'], 'acces_recup' => 42] as $field => $v) {
            $keys = TestBench::keys();
            $keys[$field] = $v;
            $response = $b->call('POST', '/api/comptes', ['identifiant' => 'champ.' . $field] + $keys);
            assert_same(400, $response->status, $field);
        }
    },

    'dérivation : connue pour un compte, leurre stable pour un inconnu' => function (): void {
        $b = new TestBench();
        $keys = $b->create();
        assert_same($keys['derivation'], $b->call('POST', '/api/derivation', ['identifiant' => 'ami.test'])->body['derivation']);
        $l1 = $b->call('POST', '/api/derivation', ['identifiant' => 'personne'])->body['derivation'];
        $l2 = $b->call('POST', '/api/derivation', ['identifiant' => 'personne'])->body['derivation'];
        assert_same($l1, $l2, 'le leurre ne change pas d\'un appel à l\'autre');
        assert_same(['algo', 'iterations', 'sel'], array_keys($l1), 'le leurre a la même forme qu\'un vrai compte');
        assert_true($l1['sel'] !== $b->call('POST', '/api/derivation', ['identifiant' => 'autre'])->body['derivation']['sel']);
    },

    'connexion : bonne clé → clé du coffre ; mauvaise ou inconnu → même 401' => function (): void {
        $b = new TestBench();
        $keys = $b->create();
        $b->cookies = [];
        $ok = $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => $keys['acces']]);
        assert_same(200, $ok->status);
        assert_same($keys['cle_mdp'], $ok->body['cle_mdp']);
        $fake = $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => TestBench::keys()['acces']]);
        $unknown = $b->call('POST', '/api/session', ['identifiant' => 'inconnu', 'acces' => $keys['acces']]);
        assert_same([401, 'identifiants_incorrects'], [$fake->status, $fake->body['erreur']]);
        assert_same($fake->body, $unknown->body, 'rien ne distingue un pseudonyme inconnu');
    },

    'état de la session : toujours 200, ouverte ou non' => function (): void {
        $b = new TestBench();
        assert_same([200, ['ouverte' => false]], [($r = $b->call('GET', '/api/session'))->status, $r->body]);
        $b->create();
        assert_same(['ouverte' => true, 'identifiant' => 'ami.test', 'recuperation' => false], $b->call('GET', '/api/session')->body);
        $b->cookies = ['__Host-piston' => str_repeat('A', 43)];
        assert_same(['ouverte' => false], $b->call('GET', '/api/session')->body, 'jeton inventé');
    },

    'déconnexion : la session ne vaut plus' => function (): void {
        $b = new TestBench();
        $b->create();
        $token = $b->cookies['__Host-piston'];
        assert_same(204, $b->call('DELETE', '/api/session')->status);
        $b->cookies = ['__Host-piston' => $token];
        assert_same(401, $b->call('GET', '/api/compte')->status);
    },

    'récupération : session limitée au changement de mot de passe' => function (): void {
        $b = new TestBench();
        $keys = $b->create();
        $b->cookies = [];
        $response = $b->call('POST', '/api/session/recuperation', ['identifiant' => 'ami.test', 'acces_recup' => $keys['acces_recup']]);
        assert_same(200, $response->status);
        assert_same($keys['cle_recup'], $response->body['cle_recup']);
        assert_same(true, $b->call('GET', '/api/compte')->body['recuperation']);
        assert_same(403, $b->call('GET', '/api/coffre')->status, 'pas de coffre en récupération');
        assert_same(403, $b->call('DELETE', '/api/compte', ['acces' => $keys['acces']])->status);
        $fresh = TestBench::keys();
        $response = $b->call('PUT', '/api/compte/acces', array_intersect_key($fresh, array_flip(['derivation', 'acces', 'cle_mdp'])));
        assert_same(200, $response->status);
        assert_same(200, $b->call('GET', '/api/coffre')->status, 'session normale après le changement');
        $b->cookies = [];
        assert_same(401, $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => $keys['acces']])->status, 'ancien mot de passe mort');
        assert_same(200, $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => $fresh['acces']])->status);
    },

    'changer de mot de passe exige l\'ancien et ferme les autres sessions' => function (): void {
        $b = new TestBench();
        $keys = $b->create();
        $other = $b->cookies;
        $b->cookies = [];
        $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => $keys['acces']]);
        $fresh = TestBench::keys();
        $without = array_intersect_key($fresh, array_flip(['derivation', 'acces', 'cle_mdp']));
        assert_same(400, $b->call('PUT', '/api/compte/acces', $without)->status, 'sans l\'ancien');
        assert_same(401, $b->call('PUT', '/api/compte/acces', $without + ['acces_actuel' => $fresh['acces']])->status, 'mauvais ancien');
        assert_same(200, $b->call('PUT', '/api/compte/acces', $without + ['acces_actuel' => $keys['acces']])->status);
        $b->cookies = $other;
        assert_same(401, $b->call('GET', '/api/compte')->status, 'l\'autre appareil est déconnecté');
    },

    'nouvelle clé de récupération' => function (): void {
        $b = new TestBench();
        $keys = $b->create();
        $fresh = TestBench::keys();
        $response = $b->call('PUT', '/api/compte/recuperation', ['acces_actuel' => $keys['acces'], 'acces_recup' => $fresh['acces_recup'], 'cle_recup' => $fresh['cle_recup']]);
        assert_same(200, $response->status);
        $b->cookies = [];
        assert_same(401, $b->call('POST', '/api/session/recuperation', ['identifiant' => 'ami.test', 'acces_recup' => $keys['acces_recup']])->status);
        assert_same(200, $b->call('POST', '/api/session/recuperation', ['identifiant' => 'ami.test', 'acces_recup' => $fresh['acces_recup']])->status);
    },

    'suppression du compte : tout part, après confirmation' => function (): void {
        $b = new TestBench();
        $keys = $b->create();
        $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => 'abc']);
        assert_same(401, $b->call('DELETE', '/api/compte', ['acces' => TestBench::keys()['acces']])->status, 'mauvaise confirmation');
        assert_same(204, $b->call('DELETE', '/api/compte', ['acces' => $keys['acces']])->status);
        foreach (['comptes', 'coffres', 'sessions'] as $t) {
            assert_same(0, (int) $b->pdo->query("SELECT COUNT(*) FROM $t")->fetchColumn(), $t);
        }
        assert_same([], $b->cookies, 'cookie effacé');
    },

    'comptes inactifs effacés après le délai' => function (): void {
        $b = new TestBench();
        $b->create('ancien');
        $b->create('recent');
        $b->pdo->exec("UPDATE comptes SET vu_le = '2020-01-01' WHERE identifiant = 'ancien'");
        assert_same(1, (new Accounts($b->pdo, $b->config))->purgeInactive());
        assert_same(['recent'], $b->pdo->query('SELECT identifiant FROM comptes')->fetchAll(PDO::FETCH_COLUMN));
    },

    'trop de tentatives de connexion : 429' => function (): void {
        $b = new TestBench();
        $b->create();
        $codes = [];
        for ($i = 0; $i < 11; $i++) {
            $codes[] = $b->call('POST', '/api/session', ['identifiant' => 'ami.test', 'acces' => TestBench::keys()['acces']])->status;
        }
        assert_same(401, $codes[9]);
        assert_same(429, $codes[10]);
        assert_true(!str_contains(json_encode($b->pdo->query('SELECT * FROM limites')->fetchAll()), $b->ip), 'IP jamais stockée en clair');
    },
];
