/** Good posting hours for each network, day by day (Monday first), in the audience's local time.
 *  Sources, read 13 December 2026: Buffer's 2026 studies (Instagram, TikTok, YouTube Shorts + Sunday long video,
 *  Facebook, LinkedIn, Threads, Bluesky, X), PostEverywhere 2026 (Pinterest). Mastodon has no real study: a common
 *  guide. Per day: the top hour, plus a second one when the same day also has a good hour 3 h or more away. */
const WEEK: Record<string, number[][]> = {
  //           Mon       Tue       Wed       Thu       Fri       Sat       Sun
  instagram: [[19],     [15, 19], [12, 18], [9],      [6, 22],  [21],     [21]],
  tiktok:    [[8, 13],  [6, 22],  [6, 22],  [13, 22], [18, 22], [17],     [9, 13]],
  youtube:   [[17, 20], [20],     [19],     [19],     [16, 19], [11, 19], [10, 19]],
  facebook:  [[21],     [8, 19],  [8, 18],  [9],      [8],      [6, 22],  [10]],
  linkedin:  [[17, 22], [16, 22], [16],     [17, 21], [15],     [9, 18],  [6, 22]],
  threads:   [[9, 12],  [10],     [9, 12],  [9],      [10],     [10],     [6, 11]],
  bluesky:   [[18, 21], [21],     [21],     [21],     [20],     [9, 17],  [9, 16]],
  x:         [[9],      [9],      [10],     [9],      [9],      [9],      [9]],
  pinterest: [[16],     [16],     [16],     [13, 22], [14],     [12],     [13]],
  mastodon:  [[9, 18],  [9, 18],  [9, 18],  [9, 18],  [9, 18],  [10],     [10]],
  // No real study for these two either: when their readers are usually around.
  discord:   [[18],     [18],     [18],     [18],     [18],     [15],     [15]],
  telegram:  [[9, 19],  [9, 19],  [9, 19],  [9, 19],  [9, 19],  [11],     [11]],
};
/** Anything else (the practice network): the same three times every day. */
const PLAIN = ["09:00", "12:30", "18:00"];

/** The week of a network as posting-time rows: one row per time, with its days as a bit mask (Monday = 1). */
export function bestTimes(provider: string): { time: string; days: number }[] {
  const week = WEEK[provider];
  if (!week) return PLAIN.map((time) => ({ time, days: 127 }));
  const rows = new Map<string, number>();
  week.forEach((hours, day) => {
    for (const h of hours) {
      const time = `${String(h).padStart(2, "0")}:00`;
      rows.set(time, (rows.get(time) ?? 0) | (1 << day));
    }
  });
  return [...rows].map(([time, days]) => ({ time, days })).sort((a, b) => a.time.localeCompare(b.time));
}
