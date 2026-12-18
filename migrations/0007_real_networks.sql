-- Phase B: a real network may still be processing a video (Instagram, Bluesky). What it was working on is kept here
-- between two runs of the clock, so the post is finished later instead of being sent twice.
ALTER TABLE posts ADD COLUMN pending TEXT;
