<?php

declare(strict_types=1);

return [
    'coffre vide à la création, puis écrit et relu' => function (): void {
        $b = new TestBench();
        $b->create();
        assert_same(['version' => 0, 'contenu' => ''], $b->call('GET', '/api/coffre')->body);
        assert_same(['version' => 1], $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => 'Q2hpZmZyZQ'])->body);
        assert_same(['version' => 1, 'contenu' => 'Q2hpZmZyZQ'], $b->call('GET', '/api/coffre')->body);
    },

    'écriture sur une version dépassée : 409 avec la version actuelle' => function (): void {
        $b = new TestBench();
        $b->create();
        $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => 'a']);
        $response = $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => 'b']);
        assert_same(409, $response->status);
        assert_same(['erreur' => 'version_depassee', 'version' => 1], $response->body);
        assert_same('a', $b->call('GET', '/api/coffre')->body['contenu'], 'rien d\'écrasé');
    },

    'contenu refusé s\'il n\'est pas du base64url, ou trop grand' => function (): void {
        $b = new TestBench(['coffre_taille_max' => 100]);
        $b->create();
        foreach (['<script>', 'a b', 42, null] as $v) {
            assert_same(400, $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => $v])->status, var_export($v, true));
        }
        assert_same(413, $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => str_repeat('a', 101)])->status);
        assert_same(400, $b->call('PUT', '/api/coffre', ['version' => -1, 'contenu' => 'a'])->status);
    },

    'chacun son coffre' => function (): void {
        $b = new TestBench();
        $b->create('premier');
        $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => 'secretpremier']);
        $b->cookies = [];
        $b->create('second');
        assert_same('', $b->call('GET', '/api/coffre')->body['contenu']);
    },

    'sans session : 401' => function (): void {
        $b = new TestBench();
        assert_same(401, $b->call('GET', '/api/coffre')->status);
        assert_same(401, $b->call('PUT', '/api/coffre', ['version' => 0, 'contenu' => 'a'])->status);
        $b->cookies = ['__Host-piston' => str_repeat('A', 43)];
        assert_same(401, $b->call('GET', '/api/coffre')->status, 'jeton inventé');
    },
];
