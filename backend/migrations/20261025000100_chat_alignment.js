export function up(pgm) {
  pgm.sql(`
    CREATE TABLE project_memberships (
      project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      ended_at timestamptz,
      PRIMARY KEY (project_id, user_id)
    );
    CREATE INDEX ix_project_memberships_user ON project_memberships(user_id, project_id) WHERE ended_at IS NULL;

    -- Existing task assignees are the only existing explicit project/user assignment.
    INSERT INTO project_memberships (project_id, user_id)
    SELECT DISTINCT project_id, assignee_id FROM tasks WHERE assignee_id IS NOT NULL
    ON CONFLICT (project_id, user_id) DO NOTHING;
    INSERT INTO project_memberships (project_id, user_id)
    SELECT DISTINCT cr.project_id, cm.user_id FROM chat_rooms cr
    JOIN chat_members cm ON cm.room_id=cr.id
    WHERE cr.project_id IS NOT NULL AND cm.left_at IS NULL
    ON CONFLICT (project_id, user_id) DO NOTHING;

    -- Give legacy projectless DMs a deterministic shared project scope. DMs
    -- without any shared project are retired so they cannot remain global.
    WITH shared_project AS (
      SELECT cr.id AS room_id, MIN(pm.project_id::text)::uuid AS project_id
      FROM chat_rooms cr
      JOIN chat_members a ON a.room_id=cr.id AND a.left_at IS NULL
      JOIN chat_members b ON b.room_id=cr.id AND b.user_id<>a.user_id AND b.left_at IS NULL
      JOIN project_memberships pm ON pm.user_id=a.user_id AND pm.ended_at IS NULL
      JOIN project_memberships other_pm ON other_pm.project_id=pm.project_id
        AND other_pm.user_id=b.user_id AND other_pm.ended_at IS NULL
      WHERE cr.type='direct' AND cr.project_id IS NULL AND cr.deleted_at IS NULL
      GROUP BY cr.id
    )
    UPDATE chat_rooms cr SET project_id=shared_project.project_id
    FROM shared_project WHERE cr.id=shared_project.room_id;
    UPDATE chat_rooms SET deleted_at=now()
      WHERE type='direct' AND project_id IS NULL AND deleted_at IS NULL;

    ALTER TABLE chat_rooms ADD COLUMN room_kind text NOT NULL DEFAULT 'group'
      CHECK (room_kind IN ('direct', 'group', 'project_direct', 'project_group', 'all_employees', 'admin'));
    UPDATE chat_rooms SET room_kind = CASE
      WHEN type = 'direct' AND project_id IS NULL THEN 'direct'
      WHEN type = 'direct' THEN 'project_direct'
      WHEN project_id IS NULL THEN 'group'
      ELSE 'project_group' END;
    ALTER TABLE chat_rooms ADD COLUMN system_key text;
    ALTER TABLE chat_rooms ADD COLUMN sort_order integer NOT NULL DEFAULT 100;
    ALTER TABLE chat_rooms ADD COLUMN dm_key_v2 text;
    UPDATE chat_rooms SET dm_key_v2 = CASE WHEN type = 'direct'
      THEN COALESCE(project_id::text || ':', '') || dm_key ELSE NULL END;
    ALTER TABLE chat_rooms DROP CONSTRAINT IF EXISTS uq_chat_rooms_dm_key;
    ALTER TABLE chat_rooms DROP CONSTRAINT IF EXISTS chat_rooms_dm_key_key;
    CREATE UNIQUE INDEX uq_chat_rooms_dm_key_v2 ON chat_rooms(dm_key_v2) WHERE dm_key_v2 IS NOT NULL;
    CREATE UNIQUE INDEX uq_chat_rooms_system_key ON chat_rooms(system_key) WHERE system_key IS NOT NULL;
    CREATE INDEX ix_chat_rooms_sort ON chat_rooms(sort_order, created_at DESC) WHERE deleted_at IS NULL;

    INSERT INTO chat_rooms(type, name, created_by, room_kind, system_key, sort_order)
    SELECT 'group', 'All Employees', u.id, 'all_employees', 'all_employees', 0
    FROM users u WHERE u.role = 'owner' AND u.status = 'active' AND u.deleted_at IS NULL
    ORDER BY u.created_at LIMIT 1
    ON CONFLICT (system_key) WHERE system_key IS NOT NULL DO NOTHING;
    INSERT INTO chat_rooms(type, name, created_by, room_kind, system_key, sort_order)
    SELECT 'group', 'Admin Chat', u.id, 'admin', 'admin', 1
    FROM users u WHERE u.role = 'owner' AND u.status = 'active' AND u.deleted_at IS NULL
    ORDER BY u.created_at LIMIT 1
    ON CONFLICT (system_key) WHERE system_key IS NOT NULL DO NOTHING;
    INSERT INTO chat_members(room_id, user_id, role)
    SELECT r.id, u.id, CASE WHEN u.id = r.created_by THEN 'moderator' ELSE 'member' END
    FROM chat_rooms r CROSS JOIN users u
    WHERE r.system_key = 'all_employees' AND u.status = 'active' AND u.deleted_at IS NULL
    ON CONFLICT (room_id, user_id) DO NOTHING;

    CREATE FUNCTION maintain_system_chat_membership() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE owner_id uuid;
    BEGIN
      IF NEW.status <> 'active' OR NEW.deleted_at IS NOT NULL THEN
        UPDATE chat_members SET left_at=COALESCE(left_at,now()) WHERE user_id=NEW.id AND left_at IS NULL;
        RETURN NEW;
      END IF;
      SELECT id INTO owner_id FROM users WHERE role='owner' AND status='active' AND deleted_at IS NULL ORDER BY created_at LIMIT 1;
      IF owner_id IS NULL THEN RETURN NEW; END IF;
      INSERT INTO chat_rooms(type,name,created_by,room_kind,system_key,sort_order)
        VALUES ('group','All Employees',owner_id,'all_employees','all_employees',0)
        ON CONFLICT (system_key) WHERE system_key IS NOT NULL DO NOTHING;
      INSERT INTO chat_rooms(type,name,created_by,room_kind,system_key,sort_order)
        VALUES ('group','Admin Chat',owner_id,'admin','admin',1)
        ON CONFLICT (system_key) WHERE system_key IS NOT NULL DO NOTHING;
      INSERT INTO chat_members(room_id,user_id,role)
        SELECT id,NEW.id,CASE WHEN NEW.id=created_by THEN 'moderator' ELSE 'member' END
        FROM chat_rooms WHERE system_key='all_employees'
        ON CONFLICT (room_id,user_id) DO UPDATE SET left_at=NULL,joined_at=now();
      IF NEW.role IN ('owner','manager') THEN
        INSERT INTO chat_members(room_id,user_id,role)
          SELECT id,NEW.id,CASE WHEN NEW.id=created_by THEN 'moderator' ELSE 'member' END
          FROM chat_rooms WHERE system_key='admin'
          ON CONFLICT (room_id,user_id) DO UPDATE SET left_at=NULL,joined_at=now();
      ELSE
        UPDATE chat_members SET left_at=COALESCE(left_at,now())
          WHERE user_id=NEW.id AND room_id IN (SELECT id FROM chat_rooms WHERE system_key='admin') AND left_at IS NULL;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER trg_users_system_chat_membership AFTER INSERT OR UPDATE OF status, role, deleted_at ON users
      FOR EACH ROW EXECUTE FUNCTION maintain_system_chat_membership();
    INSERT INTO chat_members(room_id, user_id, role)
    SELECT r.id, u.id, CASE WHEN u.id = r.created_by THEN 'moderator' ELSE 'member' END
    FROM chat_rooms r CROSS JOIN users u
    WHERE r.system_key = 'admin' AND u.role IN ('owner', 'manager') AND u.status = 'active' AND u.deleted_at IS NULL
    ON CONFLICT (room_id, user_id) DO NOTHING;
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TABLE IF EXISTS project_memberships CASCADE;
    DROP TRIGGER IF EXISTS trg_users_system_chat_membership ON users;
    DROP FUNCTION IF EXISTS maintain_system_chat_membership();
    DROP INDEX IF EXISTS uq_chat_rooms_dm_key_v2;
    DROP INDEX IF EXISTS uq_chat_rooms_system_key;
    DROP INDEX IF EXISTS ix_chat_rooms_sort;
    ALTER TABLE chat_rooms DROP COLUMN IF EXISTS dm_key_v2;
    ALTER TABLE chat_rooms DROP COLUMN IF EXISTS sort_order;
    ALTER TABLE chat_rooms DROP COLUMN IF EXISTS system_key;
    ALTER TABLE chat_rooms DROP COLUMN IF EXISTS room_kind;
    ALTER TABLE chat_rooms ADD CONSTRAINT uq_chat_rooms_dm_key UNIQUE(dm_key);
  `);
}
