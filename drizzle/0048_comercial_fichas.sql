CREATE TABLE comercial_ficha_revision (
    organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    producto_id text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    data jsonb NOT NULL,
    publicada_at timestamptz,
    PRIMARY KEY (organization_id, producto_id, revision)
);
