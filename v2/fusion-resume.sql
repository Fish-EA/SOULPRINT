CREATE TABLE IF NOT EXISTS fusion_steps(
 person TEXT NOT NULL REFERENCES jobs(person) ON DELETE CASCADE,
 token TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, expires INTEGER NOT NULL,
 PRIMARY KEY(person,token,fingerprint)
);
CREATE TRIGGER IF NOT EXISTS clear_fusion_steps AFTER UPDATE OF token,state ON jobs
WHEN NEW.token<>OLD.token OR NEW.state NOT IN ('等待生成','生成中')
BEGIN
 DELETE FROM fusion_steps WHERE person=OLD.person;
END;
