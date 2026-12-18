/** auth = the login no longer works (channel needs refreshing); rejected = the network said no to this post; temporary = try again later.
 *  `code` (optional) is a key of the browser's error dictionary, for errors shown right away (connecting). */
export class ProviderError extends Error {
  constructor(public kind: "auth" | "rejected" | "temporary", message: string, public code?: string) { super(message); }
}
