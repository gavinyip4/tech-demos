/** Working default. Swap this one line. Other candidates are in PLAN.md. */
export const SIGNATURE_TAGLINE =
  "Boards that hold up to humidity, termites and fire — with factory backup when supply slips."

export function defaultSignature(): string {
  return ["Best regards,", "Gavin", "Sanle Group", SIGNATURE_TAGLINE, "WhatsApp: +8618988677566", "https://www.sanlejt.com/"].join("\n")
}
