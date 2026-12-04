export function draftCopy(input: {
  step: "S1" | "S2" | "S3"
  channel: "email" | "whatsapp"
  company: string
  market: string
  productRoute: string
  signature: string
  hookLine?: string | null
  question?: string | null
  subjectLine?: string | null
  followUp?: string | null
  closer?: string | null
}): { subject: string; body: string } {
  const dear = greet(input.company)
  const line = (input.hookLine || fallbackLine(input.productRoute)).trim()
  const question = (input.question || "Which thickness do you reorder?").trim()
  const follow = (input.followUp || "the fibre cement boards you reorder").trim()
  const sign = input.signature.trim()
  const closer = (input.closer || "Sanle Group makes non-asbestos fibre cement boards in China. I will send one data sheet, for the size you reorder, not a catalogue.").trim()
  const subject = (input.subjectLine || fallbackSubject(input.productRoute)).trim()

  if (input.channel === "whatsapp" || input.step === "S2") {
    return {
      subject: "",
      body: `Hello, this is Gavin at Sanle.\n\nDid my note about ${follow} reach the buyer?\n\n${question}\n\n${sign}`,
    }
  }
  if (input.step === "S3") {
    return {
      subject: "Last note on fibre cement boards",
      body: `${dear},\n\nI will leave it here. If someone else buys the boards, their name is enough.\n\n${question}\n\nRegards,\n${sign}`,
    }
  }
  return {
    subject,
    body: `${dear},\n\n${line}\n\n${closer}\n\n${question}\n\nRegards,\n${sign}`,
  }
}

function greet(company: string): string {
  const latin = company.split("（")[0].split("(")[0].trim()
  if (!latin || !/^[\x00-\x7F]+$/.test(latin)) return "Hello"
  const short = latin.replace(/\s+(boards?|supply|demo|co\.?|ltd\.?|limited|group|studio|company)$/i, "").trim()
  return `Dear ${short || latin} team`
}

function fallbackSubject(route: string): string {
  if (/地板|MFB/i.test(route)) return "Floor board or a flat wall sheet?"
  return "Fibre cement boards from our plant"
}

function fallbackLine(route: string): string {
  if (/地板|MFB/i.test(route)) return "A floor board and a flat wall sheet are different products. I need to know which one you buy before I send anything."
  return "I make non-asbestos fibre cement boards at our plant in China. One thickness is enough for me to send the right sheet."
}
