-- Optional text for the gardener page. The existing profile policies restrict
-- reads to the owner and garden or plant peers, and updates to the owner alone.
alter table public.profiles
    add column if not exists bio text check (char_length(bio) <= 500),
    add column if not exists website text check (
        char_length(website) <= 2048 and website ~ '^https?://[^[:space:]]+$'
    );
