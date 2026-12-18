-- Numbers per account (Instagram, YouTube… each count their own), a weekly posting schedule and a pause per account.
CREATE TABLE net_metrics (
  post_id TEXT NOT NULL,
  network TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  saves INTEGER NOT NULL DEFAULT 0,
  watched INTEGER,                  -- average % of the video watched on that network
  updated_at INTEGER,
  PRIMARY KEY (post_id, network)
);
INSERT INTO net_metrics (post_id, network, views, likes, comments, watched)
  SELECT m.post_id, COALESCE((SELECT network FROM post_targets t WHERE t.post_id = m.post_id ORDER BY network LIMIT 1), 'IG'), m.views, m.likes, m.comments, m.watched FROM metrics m;
DROP TABLE metrics;
-- Totals of one post over its accounts. Watched is weighted by views.
CREATE VIEW metrics AS
  SELECT post_id, SUM(views) AS views, SUM(likes) AS likes, SUM(comments) AS comments, SUM(shares) AS shares, SUM(saves) AS saves,
         CAST(ROUND(SUM(COALESCE(watched, 0) * views) * 1.0 / MAX(SUM(views), 1)) AS INTEGER) AS watched
  FROM net_metrics GROUP BY post_id;

ALTER TABLE channels ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE channels ADD COLUMN schedule TEXT NOT NULL DEFAULT '';   -- JSON: 7 lists of times, Monday first
