/** The link the owner of a shared copy sends to relatives. What it names stays in the browser: a `#` part never reaches a server. */
export interface Invitation {
  file: string;
  /** Of the owner's key (io/sealed.ts). */
  fingerprint: string;
}
const LINK = /#bersama=([\w-]{10,200})\.([\w-]{22})$/;
export const invitationLink = ({ file, fingerprint }: Invitation, page = location.origin + location.pathname): string => `${page}#bersama=${file}.${fingerprint}`;
export function readInvitation(link: string): Invitation | null {
  const m = LINK.exec(link.trim());
  return m && { file: m[1], fingerprint: m[2] };
}
