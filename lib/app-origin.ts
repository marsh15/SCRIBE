/** Where storage reaches this deployment: NEXT_PUBLIC_APP_URL if it is an address, with or without https://, else the request. */
export function appOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  for (const candidate of configured ? [configured, `https://${configured}`] : []) {
    const { origin, protocol } = URL.parse(candidate) ?? {};
    if (origin && protocol?.startsWith("http")) return origin;
  }
  if (configured) console.warn("NEXT_PUBLIC_APP_URL is not a web address; using the address of the request");
  return new URL(req.url).origin;
}
