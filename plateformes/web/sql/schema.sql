-- Piston web: MariaDB schema (10.6 or later).
--
-- The server keeps only what a person needs to sign in and find their vault again.
-- Everything that is theirs (profile, CV, listings, application packages, AI keys) is in `coffres.contenu`,
-- encrypted in their browser: unreadable here.
-- The tests load this same file into SQLite (see Database::toSqlite).

CREATE TABLE IF NOT EXISTS comptes (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    identifiant VARCHAR(64) NOT NULL UNIQUE,
    derivation VARCHAR(512) NOT NULL,
    verif VARCHAR(255) NOT NULL,
    verif_recup VARCHAR(255) NOT NULL,
    cle_mdp VARCHAR(255) NOT NULL,
    cle_recup VARCHAR(255) NOT NULL,
    vu_le CHAR(10) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS coffres (
    compte_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    version INT UNSIGNED NOT NULL,
    contenu LONGTEXT NOT NULL,
    FOREIGN KEY (compte_id) REFERENCES comptes (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS sessions (
    empreinte CHAR(64) NOT NULL PRIMARY KEY,
    compte_id BIGINT UNSIGNED NOT NULL,
    recuperation TINYINT NOT NULL DEFAULT 0,
    expire_le BIGINT NOT NULL,
    FOREIGN KEY (compte_id) REFERENCES comptes (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS limites (
    cle CHAR(64) NOT NULL,
    fenetre BIGINT NOT NULL,
    nombre INT NOT NULL,
    PRIMARY KEY (cle, fenetre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
