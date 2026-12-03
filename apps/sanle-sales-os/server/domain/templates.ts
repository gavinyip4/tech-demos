export function draftCopy(input: {
  step: "S1" | "S2" | "S3"
  channel: "email" | "whatsapp"
  company: string
  market: string
  productRoute: string
  signature: string
  hookLine?: string | null
  question?: string | null
}): { subject: string; body: string } {
  const who = input.company.match(/\(([^)]+)\)/)?.[1] ?? input.company
  const dear = /^[\x00-\x7F]+$/.test(who) ? `Dear ${who} team` : "Hello"
  const line = (input.hookLine || fallbackLine(input.productRoute)).trim()
  const question = (input.question || "Which thickness do you replenish most?").trim()
  const sign = input.signature.trim()

  if (input.channel === "whatsapp" || input.step === "S2") {
    return {
      subject: "",
      body: `Hello, this is Gavin from Sanle Group.\n\nI have not heard back. A phone call or WhatsApp reply is enough if this missed the buyer.\n\n${question}\n\n${sign}`,
    }
  }
  if (input.step === "S3") {
    return {
      subject: `Fibre cement boards — did I reach the right person?`,
      body: `${dear},\n\nI have not heard back. If someone else buys the boards, please point me to them.\n\n${question}\n\nRegards,\n${sign}`,
    }
  }
  return {
    subject: `Fibre cement boards — ${subjectHint(input.productRoute, input.market)}`,
    body: `${dear},\n\n${line}\n\nWe make non-asbestos fibre cement boards in China. I can send a data sheet after one answer.\n\n${question}\n\nRegards,\n${sign}`,
  }
}

function subjectHint(route: string, market: string): string {
  if (/外墙|facade|幕墙/.test(route)) return "facade boards"
  if (/4/.test(route) && /6/.test(route)) return "4 mm and 6 mm flat sheets"
  if (/零售|连锁/.test(route)) return "store replenishment"
  return market
}

function fallbackLine(route: string): string {
  if (/地板|MFB/i.test(route)) return "Please tell me first if this is flooring or a flat sheet. I will not guess."
  return "This note is about non-asbestos fibre cement flat boards."
}
