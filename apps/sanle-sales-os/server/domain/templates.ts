export function draftCopy(input: {
  step: "S1" | "S2" | "S3"
  channel: "email" | "whatsapp"
  company: string
  market: string
  productRoute: string
  signature: string
}): { subject: string; body: string } {
  const who = input.company.match(/\(([^)]+)\)/)?.[1] ?? input.company
  const dear = /^[\x00-\x7F]+$/.test(who) ? `Dear ${who} team` : "Hello"
  const hook = hookFor(input.productRoute, input.market)
  const sign = input.signature.trim()

  if (input.channel === "whatsapp" || input.step === "S2") {
    return {
      subject: "",
      body: `Hello, this is Gavin from Sanle Group.\n\n${hook}\n\nWhich thickness do you replenish most, and is it for stock or a project? I can send the data sheet after that.\n\n${sign}`,
    }
  }
  if (input.step === "S3") {
    return {
      subject: `Fibre cement boards — did I reach the right person?`,
      body: `${dear},\n\nI have not heard back. If someone else buys fibre cement boards, please point me to them.\n\nA short note on thickness, quantity and port is enough.\n\nRegards,\n${sign}`,
    }
  }
  return {
    subject: `Fibre cement boards — ${subjectHint(input.productRoute, input.market)}`,
    body: `${dear},\n\n${hook}\n\nWe are Sanle Group in China. We manufacture non-asbestos fibre cement flat boards. I can send matching data sheets after a short brief.\n\nPlease share:\n1) thickness and sheet size you replenish most\n2) rough quantity (stock or project)\n3) main application\n4) destination port\n\nIf purchasing sits with a colleague, please forward this.\n\nRegards,\n${sign}`,
  }
}

function subjectHint(route: string, market: string): string {
  if (/外墙|facade|幕墙/.test(route)) return "facade boards"
  if (/4/.test(route) && /6/.test(route)) return "4 mm and 6 mm flat sheets"
  if (/零售|连锁/.test(route)) return "store replenishment"
  return market
}

function hookFor(route: string, market: string): string {
  if (/外墙|facade|幕墙/.test(route)) return `You specify fibre cement for facade work in ${market}.`
  if (/4/.test(route) && /6/.test(route)) return "Your sizes look close to 4 mm and 6 mm flat sheets."
  if (/零售|连锁/.test(route)) return "For retail replenishment, thickness and packaging need to match what you already sell."
  if (/地板|MFB/i.test(route)) return "Please tell me first if this is flooring or a flat sheet. I will not guess."
  return `This note is about non-asbestos fibre cement flat boards for ${market}.`
}
