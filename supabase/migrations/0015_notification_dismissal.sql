-- Dismissing an assignment hides it across devices. Keep the notification
-- row so the notify function can still count sends and suppress duplicates.
-- The recipient-only update policy from 0012 checks user_id on every change.
alter table public.notifications add column if not exists dismissed_at timestamptz;
grant update (dismissed_at) on public.notifications to authenticated;

create index if not exists notifications_inbox_idx
    on public.notifications (user_id, created_at desc) where dismissed_at is null;
