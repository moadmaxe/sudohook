import { parse, uid } from "./util";
import type { Env } from "./types";

/** Short texts for emails, in the person's language. The app itself translates in the browser (public/i18n.js). */
const MAIL: Record<string, Record<string, [string, string]>> = {
  en: {
    failed: ["A post didn't go out on {channel}", "Your post planned for {when} on {channel} was not published.\n\nReason: {reason}\n\nOpen SudoHook to try again: {link}"],
    pin_comment: ["Pin your comment on {channel}", "Your post and its comment are up. Pin the comment here: {url}"],
    cover_failed: ["Your thumbnail didn't go out on {channel}", "The post is published, but its thumbnail was refused.\n\nReason: {reason}\n\n{link}"],
    comment_failed: ["Your first comment didn't go out on {channel}", "The post is published, but its first comment was refused.\n\nReason: {reason}\n\n{link}"],
    needs_refresh: ["{channel} needs refreshing", "SudoHook can no longer post to {channel}. Its login expired or was removed.\n\nOne click fixes it: {link}"],
    approval: ["{who} sent a post for approval", "{who} wrote a post for {channel} and is waiting for your approval.\n\nReview it: {link}"],
    approved: ["Your post was approved", "Your post for {channel} was approved and is scheduled.\n\n{link}"],
    rejected: ["Your post needs changes", "Your post for {channel} was sent back to drafts.\n\n{link}"],
    invite: ["{who} invited you to {ws} on SudoHook", "{who} invited you to join the workspace {ws} on SudoHook.\n\nAccept the invitation (valid 7 days): {link}"],
    repost: ["A winner will be posted again on {channel}", "Automatic reposting planned one of your best posts again on {channel}, {when}.\n\nCancel or change it here: {link}"],
    code: ["{code} is your SudoHook code", "Your code: {code}\n\nType it on SudoHook to confirm your email. It works for 10 minutes.\n\nIf you didn't ask for it, ignore this email."],
    reset: ["Reset your SudoHook password", "Someone (hopefully you) asked to reset your password.\n\nChoose a new one within 1 hour: {link}\n\nIf it wasn't you, ignore this email."],
  },
  fr: {
    failed: ["Un post n'est pas parti sur {channel}", "Ton post prévu {when} sur {channel} n'a pas été publié.\n\nRaison : {reason}\n\nOuvre SudoHook pour réessayer : {link}"],
    pin_comment: ["Épingle ton commentaire sur {channel}", "Ton post et son commentaire sont en ligne. Épingle le commentaire ici : {url}"],
    cover_failed: ["Ta miniature n'est pas partie sur {channel}", "Le post est publié, mais sa miniature a été refusée.\n\nRaison : {reason}\n\n{link}"],
    comment_failed: ["Ton premier commentaire n'est pas parti sur {channel}", "Le post est publié, mais son premier commentaire a été refusé.\n\nRaison : {reason}\n\n{link}"],
    needs_refresh: ["{channel} doit être reconnecté", "SudoHook ne peut plus publier sur {channel}. La connexion a expiré ou a été retirée.\n\nUn clic suffit : {link}"],
    approval: ["{who} attend ta validation", "{who} a écrit un post pour {channel} et attend ta validation.\n\nLe voir : {link}"],
    approved: ["Ton post a été validé", "Ton post pour {channel} a été validé et il est programmé.\n\n{link}"],
    rejected: ["Ton post est à revoir", "Ton post pour {channel} est revenu dans les brouillons.\n\n{link}"],
    invite: ["{who} t'invite dans {ws} sur SudoHook", "{who} t'invite à rejoindre l'espace {ws} sur SudoHook.\n\nAccepter l'invitation (valable 7 jours) : {link}"],
    repost: ["Un post gagnant repart sur {channel}", "La republication automatique a reprogrammé un de tes meilleurs posts sur {channel}, {when}.\n\nL'annuler ou le changer : {link}"],
    code: ["{code} : votre code SudoHook", "Votre code : {code}\n\nSaisissez-le sur SudoHook pour confirmer votre adresse e-mail. Il est valable 10 minutes.\n\nSi vous n'avez rien demandé, ignorez cet e-mail."],
    reset: ["Nouveau mot de passe SudoHook", "Quelqu'un (toi, on espère) a demandé un nouveau mot de passe.\n\nChoisis-le dans l'heure : {link}\n\nSi ce n'était pas toi, ignore cet e-mail."],
  },
};
const fill = (s: string, v: Record<string, unknown>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The same words as the plain email, laid out: the name, a title, the code in large or a button for the link. Tables
 *  and inline styles only, which is what mail programs understand. */
export function emailHtml(subject: string, body: string, code: string, lang: string, base = "") {
  const button = lang === "fr" ? "Ouvrir" : "Open";
  const blocks = body.split("\n\n").map((part) => {
    if (code && part.includes(code)) return `<div style="margin:0 0 22px;padding:20px 8px;background:#fdeadc;border-radius:16px;text-align:center;font-size:40px;line-height:1.2;font-weight:800;letter-spacing:10px;color:#1f1c19">${esc(code)}</div>`;
    const link = part.match(/https?:\/\/\S+/)?.[0];
    const words = esc(part.replace(link ?? "", "").replace(/\s*:\s*$/, "").trim()).replace(/\n/g, "<br>");
    const text = words ? `<p style="margin:0 0 18px;font-size:16px;line-height:1.55;color:#4a443d">${words}</p>` : "";
    return link ? `${text}<p style="margin:0 0 22px"><a href="${esc(link)}" style="display:inline-block;background:#f0a878;color:#2b170a;text-decoration:none;font-weight:700;font-size:16px;padding:14px 30px;border-radius:999px">${button}</a></p>` : text;
  }).join("");
  const title = esc(code ? (lang === "fr" ? "Votre code de connexion" : "Your sign-in code") : subject);
  return `<!doctype html><html lang="${lang === "fr" ? "fr" : "en"}"><body style="margin:0;padding:0;background:#f3f0ea;font-family:Figtree,-apple-system,'Segoe UI',Roboto,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f0ea"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:0 0 22px 22px">
<tr><td style="height:8px;line-height:8px;font-size:0;background:#f0a878;background-image:linear-gradient(90deg,#f7c59f,#f0a878,#e9959f,#b3a6ee)">&nbsp;</td></tr>
<tr><td style="padding:26px 32px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="width:36px"><img src="${base}/logo-email.png" width="36" height="36" alt="" style="display:block;border:0"></td><td style="padding-left:10px;font-size:20px;font-weight:800;color:#1f1c19">sudohook</td></tr></table></td></tr>
<tr><td style="padding:26px 32px 14px"><h1 style="margin:0 0 18px;font-size:25px;line-height:1.2;color:#1f1c19">${title}</h1>${blocks}</td></tr></table>
<p style="margin:18px 0 0;font-size:12px;color:#8a837a">SudoHook · <a href="${base}" style="color:#8a837a">${base.replace(/^https?:\/\//, "")}</a></p>
</td></tr></table></body></html>`;
}

/** Emails go through this one door. Online they are sent by Resend; on the laptop (or with no key) they wait in the
 *  outbox, visible in Test mode. Says whether it went. */
export async function sendEmail(env: Env, to: string, kind: string, lang: string, vars: Record<string, unknown>): Promise<boolean> {
  const [subject, body] = (MAIL[lang] ?? MAIL.en)[kind] ?? MAIL.en[kind];
  if (env.LOCAL !== "1" && env.RESEND_API_KEY) {
    try {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", signal: AbortSignal.timeout(15_000),
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: env.MAIL_FROM || "SudoHook <hello@example.com>", reply_to: env.CONTACT_EMAIL || undefined, to: [to], subject: fill(subject, vars), text: fill(body, vars), html: emailHtml(fill(subject, vars), fill(body, vars), kind === "code" ? String(vars.code) : "", lang, env.APP_URL || "") }),
      });
      if (r.ok) return true;
      console.error("email", r.status, (await r.text()).slice(0, 300));
    } catch (e) { console.error("email", e instanceof Error ? e.message : e); }
    return false;
  }
  await env.DB.prepare(`INSERT INTO outbox (id, to_email, subject, body, created_at) VALUES (?,?,?,?,?)`)
    .bind(uid(), to, fill(subject, vars), fill(body, vars), Date.now()).run();
  return true;
}

/** Which notifications a person gets, in the app and by email (Account → Notifications). */
export const NOTE_KINDS = ["failed", "needs_refresh", "approval", "approved", "rejected"] as const;
export function noteChoice(prefs: any, kind: string) {
  const n = prefs?.notify?.[kind] ?? {};
  return { app: n.app !== false, email: n.email !== false };
}

/** Tells people about something that needs them: in the app, and by email if they want. */
export async function notify(env: Env, o: { workspaceId: string; users: string[]; kind: string; data: Record<string, unknown>; link: string; origin: string }) {
  const people = [...new Set(o.users)];
  if (!people.length) return;
  const rows = (await env.DB.prepare(`SELECT id, email, lang, prefs FROM users WHERE id IN (${people.map(() => "?").join(",")})`).bind(...people).all<any>()).results;
  for (const u of rows) {
    const choice = noteChoice(parse(u.prefs, {}), o.kind);
    if (choice.app) await env.DB.prepare(`INSERT INTO notifications (id, user_id, workspace_id, kind, data, link, created_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(uid(), u.id, o.workspaceId, o.kind, JSON.stringify(o.data), o.link, Date.now()).run();
    if (choice.email) await sendEmail(env, u.email, o.kind, u.lang, { ...o.data, link: o.origin + o.link });
  }
}

/** Owners and admins of a workspace: the people who fix channels and approve posts. */
export async function managers(env: Env, workspaceId: string) {
  return (await env.DB.prepare(`SELECT user_id FROM members WHERE workspace_id=? AND role IN ('owner','admin')`).bind(workspaceId).all<{ user_id: string }>()).results.map((r) => r.user_id);
}
