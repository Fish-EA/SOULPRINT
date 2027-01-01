CREATE TABLE IF NOT EXISTS quota(id INTEGER PRIMARY KEY, capacity REAL, traffic REAL, entered INTEGER, used REAL, synced INTEGER);
CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY,note TEXT NOT NULL,token TEXT UNIQUE,device TEXT,items TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS revisions(seq INTEGER PRIMARY KEY AUTOINCREMENT,person TEXT REFERENCES people(id),stamp INTEGER,answers TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS rev_person ON revisions(person,seq);
CREATE TABLE IF NOT EXISTS chat_enabled(person TEXT PRIMARY KEY REFERENCES people(id));
CREATE TABLE IF NOT EXISTS speaker_review(revision INTEGER PRIMARY KEY REFERENCES revisions(seq), target TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS photo_off(person TEXT PRIMARY KEY REFERENCES people(id));
CREATE TABLE IF NOT EXISTS shots(id TEXT PRIMARY KEY,person TEXT REFERENCES people(id),source TEXT,mime TEXT,body TEXT DEFAULT '',target TEXT DEFAULT '',ready INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS shots_person ON shots(person);
CREATE TABLE IF NOT EXISTS analyses(person TEXT PRIMARY KEY REFERENCES people(id),stamp INTEGER,report TEXT);
CREATE TABLE IF NOT EXISTS providers(id TEXT PRIMARY KEY,name TEXT,format TEXT,baseUrl TEXT,model TEXT,secret TEXT,priceIn REAL,priceOut REAL);
CREATE TABLE IF NOT EXISTS ai_versions(seq INTEGER PRIMARY KEY,stamp INTEGER,settings TEXT);
CREATE TABLE IF NOT EXISTS usage_log(seq INTEGER PRIMARY KEY,stamp INTEGER,person TEXT,task TEXT,model TEXT,inp INTEGER,outp INTEGER,cost REAL);
CREATE INDEX IF NOT EXISTS usage_time ON usage_log(stamp);

CREATE TABLE IF NOT EXISTS supplements(person TEXT PRIMARY KEY REFERENCES people(id), note TEXT);
CREATE TABLE IF NOT EXISTS jobs(person TEXT PRIMARY KEY REFERENCES people(id), token TEXT, state TEXT DEFAULT '等待生成', lease INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS skills(seq INTEGER PRIMARY KEY, person TEXT REFERENCES people(id), token TEXT UNIQUE, stamp INTEGER, revision INTEGER, kind TEXT, payload TEXT);
CREATE INDEX IF NOT EXISTS skill_person ON skills(person,seq);
CREATE TRIGGER IF NOT EXISTS fuse_submit AFTER INSERT ON revisions WHEN 1 BEGIN
 DELETE FROM analyses WHERE person=NEW.person;
 INSERT INTO jobs(person,token) SELECT NEW.person,hex(randomblob(16)) WHERE EXISTS(SELECT 1 FROM revisions WHERE person=NEW.person)
 ON CONFLICT(person) DO UPDATE SET token=excluded.token,state='等待生成',lease=0;
END;
CREATE TRIGGER IF NOT EXISTS fuse_speaker AFTER INSERT ON speaker_review WHEN NEW.revision=(SELECT max(seq) FROM revisions WHERE person=(SELECT person FROM revisions WHERE seq=NEW.revision)) BEGIN
 DELETE FROM analyses WHERE person=(SELECT person FROM revisions WHERE seq=NEW.revision);
 INSERT INTO jobs(person,token) SELECT (SELECT person FROM revisions WHERE seq=NEW.revision),hex(randomblob(16)) WHERE EXISTS(SELECT 1 FROM revisions WHERE person=(SELECT person FROM revisions WHERE seq=NEW.revision))
 ON CONFLICT(person) DO UPDATE SET token=excluded.token,state='等待生成',lease=0;
END;
CREATE TRIGGER IF NOT EXISTS fuse_material AFTER UPDATE OF body,target ON shots WHEN NEW.body IS NOT OLD.body OR NEW.target IS NOT OLD.target BEGIN
 DELETE FROM analyses WHERE person=NEW.person;
 INSERT INTO jobs(person,token) SELECT NEW.person,hex(randomblob(16)) WHERE EXISTS(SELECT 1 FROM revisions WHERE person=NEW.person)
 ON CONFLICT(person) DO UPDATE SET token=excluded.token,state='等待生成',lease=0;
END;
CREATE TRIGGER IF NOT EXISTS fuse_supplement AFTER INSERT ON supplements WHEN 1 BEGIN
 DELETE FROM analyses WHERE person=NEW.person;
 INSERT INTO jobs(person,token) SELECT NEW.person,hex(randomblob(16)) WHERE EXISTS(SELECT 1 FROM revisions WHERE person=NEW.person)
 ON CONFLICT(person) DO UPDATE SET token=excluded.token,state='等待生成',lease=0;
END;
CREATE TABLE IF NOT EXISTS library(id TEXT PRIMARY KEY,label TEXT UNIQUE,chapter TEXT);
CREATE TABLE IF NOT EXISTS limits(person TEXT PRIMARY KEY REFERENCES people(id),cap INTEGER);
CREATE TABLE IF NOT EXISTS followups(id TEXT PRIMARY KEY,person TEXT REFERENCES people(id),qid TEXT,digest TEXT,label TEXT,UNIQUE(person,qid,digest));
CREATE TABLE IF NOT EXISTS trials(seq INTEGER PRIMARY KEY,skill INTEGER REFERENCES skills(seq),edition TEXT,message TEXT,reply TEXT,feedback TEXT);
CREATE INDEX IF NOT EXISTS trial_skill ON trials(skill,edition,seq);
CREATE TRIGGER IF NOT EXISTS apply_feedback AFTER UPDATE OF feedback ON trials WHEN OLD.feedback IS NULL BEGIN
 INSERT INTO supplements(person,note) SELECT person,'测试反馈 # '||NEW.seq||' · '||NEW.feedback FROM skills WHERE seq=NEW.skill
 ON CONFLICT(person) DO UPDATE SET note=supplements.note||char(10)||excluded.note;
END;
CREATE TRIGGER IF NOT EXISTS revise_supplement AFTER UPDATE ON supplements BEGIN
 INSERT INTO jobs(person,token) VALUES(NEW.person,hex(randomblob(16))) ON CONFLICT(person) DO UPDATE SET token=excluded.token,state='等待生成',lease=0;
END;
CREATE TABLE IF NOT EXISTS recycled(id TEXT PRIMARY KEY REFERENCES library(id),stamp INTEGER);
CREATE TABLE IF NOT EXISTS site_versions(seq INTEGER PRIMARY KEY,stamp INTEGER,settings TEXT);
CREATE TABLE IF NOT EXISTS public_calls(request TEXT PRIMARY KEY,stamp INTEGER,task TEXT);
CREATE INDEX IF NOT EXISTS public_time ON public_calls(stamp);
CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY,stamp INTEGER,event TEXT);
CREATE TRIGGER IF NOT EXISTS audit_site AFTER INSERT ON site_versions BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'更新网站设置'); END;
CREATE TRIGGER IF NOT EXISTS audit_model AFTER INSERT ON providers BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'保存模型接口'); END;
CREATE TRIGGER IF NOT EXISTS audit_ai AFTER INSERT ON ai_versions BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'保存 AI 任务配置'); END;
CREATE TRIGGER IF NOT EXISTS audit_pool AFTER INSERT ON recycled BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'公共题移回候选池'); END;
CREATE TRIGGER IF NOT EXISTS audit_restore AFTER DELETE ON recycled BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'候选题恢复到公共题库'); END;
CREATE TRIGGER IF NOT EXISTS audit_collect AFTER INSERT ON library BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'收录公共题'); END;
CREATE TRIGGER IF NOT EXISTS audit_feedback AFTER UPDATE OF feedback ON trials BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'采用测试反馈'); END;
CREATE TRIGGER IF NOT EXISTS audit_link AFTER UPDATE OF token ON people BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'重发或撤销专属链接'); END;
CREATE TRIGGER IF NOT EXISTS audit_skill AFTER INSERT ON skills BEGIN INSERT INTO audit(stamp,event) VALUES(unixepoch()*1000,'保存人格版本'); END;
CREATE TABLE IF NOT EXISTS burst(bucket TEXT PRIMARY KEY, expires INTEGER, hits INTEGER);
CREATE TABLE IF NOT EXISTS shot_time(id TEXT PRIMARY KEY REFERENCES shots(id) ON DELETE CASCADE,stamp INTEGER);
INSERT OR IGNORE INTO shot_time SELECT id,unixepoch()*1000 FROM shots;
CREATE TRIGGER IF NOT EXISTS date_shot AFTER INSERT ON shots BEGIN
 INSERT INTO shot_time VALUES(NEW.id,unixepoch()*1000);
END;
CREATE TABLE IF NOT EXISTS retention(person TEXT PRIMARY KEY REFERENCES people(id),policy TEXT);
CREATE TABLE IF NOT EXISTS login_codes(id TEXT PRIMARY KEY,stamp INTEGER,proof TEXT,tries INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS login_sessions(proof TEXT PRIMARY KEY,expires INTEGER);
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
