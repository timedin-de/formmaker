/** The `Cookie` header value a browser would send after a login response. */
export function sessionCookie(login: Response): string {
  return login.headers.getSetCookie()[0].split(';')[0];
}
