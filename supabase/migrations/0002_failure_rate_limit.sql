-- GastroFlow 0002: count only failed attempts in rate-limit buckets (CLAUDE.md §3.7).
--
-- Staff login (and, later, the guest session PIN) must count *failures* only,
-- and a success must never clear the bucket; otherwise an insider who knows
-- one valid PIN could interleave "4 guesses + 1 own login" forever.
--
-- To stay atomic under parallel guessing, a caller *reserves* a failure slot
-- before checking the secret and *releases* that same slot when the check
-- succeeds. Net effect: only failures stay counted, a full bucket refuses
-- without incrementing, and concurrent guesses can never exceed p_max per
-- window (a plain "read, verify, then increment" would let a burst of
-- parallel requests all pass the read).

-- Atomically takes one attempt slot. Returns false (and changes nothing) when
-- the current window already holds p_max attempts. An expired window restarts.
create function public.reserve_rate_limit_attempt(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := now();
  v_attempts integer;
begin
  if p_key is null or char_length(p_key) not between 1 and 200
     or p_max is null or p_max < 1 or p_max > 1000000
     or p_window_seconds is null or p_window_seconds not between 1 and 86400 then
    raise exception 'GF_INVALID_INPUT: reserve_rate_limit_attempt arguments out of range'
      using errcode = 'P0001';
  end if;

  insert into public.rate_limits as rl (bucket_key, window_start, attempts)
  values (p_key, v_now, 1)
  on conflict (bucket_key) do update
    set window_start = case
          when rl.window_start <= v_now - make_interval(secs => p_window_seconds) then v_now
          else rl.window_start
        end,
        attempts = case
          when rl.window_start <= v_now - make_interval(secs => p_window_seconds) then 1
          else rl.attempts + 1
        end
    -- Full and still inside the window: leave the row untouched (no increment).
    where rl.window_start <= v_now - make_interval(secs => p_window_seconds)
       or rl.attempts < p_max
  returning attempts into v_attempts;

  return v_attempts is not null;
end;
$$;

-- Gives back one slot taken by reserve_rate_limit_attempt (the attempt
-- succeeded). Only touches a bucket whose window is still current; never
-- goes below zero; never deletes the bucket.
create function public.release_rate_limit_attempt(p_key text, p_window_seconds integer)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if p_key is null or char_length(p_key) not between 1 and 200
     or p_window_seconds is null or p_window_seconds not between 1 and 86400 then
    raise exception 'GF_INVALID_INPUT: release_rate_limit_attempt arguments out of range'
      using errcode = 'P0001';
  end if;

  update public.rate_limits
  set attempts = greatest(attempts - 1, 0)
  where bucket_key = p_key
    and window_start > now() - make_interval(secs => p_window_seconds);
end;
$$;

-- Lockdown (CLAUDE.md §3.2).
revoke execute on function public.reserve_rate_limit_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_rate_limit_attempt(text, integer, integer) to service_role;
revoke execute on function public.release_rate_limit_attempt(text, integer) from public, anon, authenticated;
grant execute on function public.release_rate_limit_attempt(text, integer) to service_role;
