export function up(pgm) {
  pgm.sql(`
    ALTER TABLE project_memberships
      ADD COLUMN task_assignment_count integer NOT NULL DEFAULT 0 CHECK (task_assignment_count >= 0),
      ADD COLUMN manually_added boolean NOT NULL DEFAULT false;

    UPDATE project_memberships pm
    SET task_assignment_count = counts.assignment_count, ended_at = NULL
    FROM (
      SELECT project_id, assignee_id AS user_id, COUNT(*)::integer AS assignment_count
      FROM tasks WHERE assignee_id IS NOT NULL
      GROUP BY project_id, assignee_id
    ) counts
    WHERE pm.project_id = counts.project_id AND pm.user_id = counts.user_id;

    -- Current active memberships that were not inferred from task assignment
    -- remain explicit memberships managed through the project membership API.
    UPDATE project_memberships SET manually_added = true
    WHERE ended_at IS NULL AND task_assignment_count = 0;

    -- Project group rooms include every active project member. This covers
    -- both members assigned by a task and members explicitly added by a manager.
    INSERT INTO chat_members (room_id, user_id, role)
    SELECT cr.id, pm.user_id, 'member'
    FROM chat_rooms cr
    JOIN project_memberships pm ON pm.project_id = cr.project_id AND pm.ended_at IS NULL
    WHERE cr.room_kind = 'project_group' AND cr.deleted_at IS NULL
    ON CONFLICT (room_id, user_id) DO UPDATE SET left_at = NULL, joined_at = now();

    CREATE FUNCTION sync_project_task_chat_membership() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      affected_project uuid;
      affected_user uuid;
      assigned_count integer;
      keep_membership boolean;
    BEGIN
      FOR affected_project, affected_user IN
        SELECT DISTINCT project_id, user_id FROM (
          SELECT OLD.project_id, OLD.assignee_id AS user_id WHERE TG_OP <> 'INSERT' AND OLD.assignee_id IS NOT NULL
          UNION ALL
          SELECT NEW.project_id, NEW.assignee_id AS user_id WHERE TG_OP <> 'DELETE' AND NEW.assignee_id IS NOT NULL
        ) changed
      LOOP
        SELECT COUNT(*)::integer INTO assigned_count
        FROM tasks WHERE project_id = affected_project AND assignee_id = affected_user;

        INSERT INTO project_memberships(project_id, user_id, task_assignment_count, manually_added)
        VALUES (affected_project, affected_user, assigned_count, false)
        ON CONFLICT (project_id, user_id) DO UPDATE
          SET task_assignment_count = EXCLUDED.task_assignment_count,
              ended_at = CASE
                WHEN EXCLUDED.task_assignment_count > 0 OR project_memberships.manually_added THEN NULL
                ELSE COALESCE(project_memberships.ended_at, now())
              END;

        SELECT (task_assignment_count > 0 OR manually_added)
        INTO keep_membership
        FROM project_memberships
        WHERE project_id = affected_project AND user_id = affected_user;

        IF keep_membership THEN
          INSERT INTO chat_members(room_id, user_id, role)
          SELECT cr.id, affected_user, 'member'
          FROM chat_rooms cr
          WHERE cr.project_id = affected_project AND cr.room_kind = 'project_group' AND cr.deleted_at IS NULL
          ON CONFLICT (room_id, user_id) DO UPDATE SET left_at = NULL, joined_at = now()
          WHERE chat_members.left_at IS NOT NULL;
        ELSE
          UPDATE chat_members cm SET left_at = COALESCE(cm.left_at, now())
          FROM chat_rooms cr
          WHERE cm.room_id = cr.id AND cr.project_id = affected_project
            AND cr.room_kind = 'project_group' AND cm.user_id = affected_user AND cm.left_at IS NULL;
        END IF;
      END LOOP;
      RETURN NULL;
    END $$;

    CREATE TRIGGER trg_sync_project_task_chat_membership
      AFTER INSERT OR DELETE OR UPDATE OF project_id, assignee_id ON tasks
      FOR EACH ROW EXECUTE FUNCTION sync_project_task_chat_membership();
  `);
}

export function down(pgm) {
  pgm.sql(`
    DROP TRIGGER IF EXISTS trg_sync_project_task_chat_membership ON tasks;
    DROP FUNCTION IF EXISTS sync_project_task_chat_membership();
    ALTER TABLE project_memberships DROP COLUMN IF EXISTS manually_added;
    ALTER TABLE project_memberships DROP COLUMN IF EXISTS task_assignment_count;
  `);
}
