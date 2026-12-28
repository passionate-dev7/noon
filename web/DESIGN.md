# Noon, design

**A product, not a poster.** White ground, hairline borders, one surface level, and a single yellow reserved for the small mark and the active state. Every figure is read from the chain or recorded from it, and sits in a table or a ticket the way it does in a trading product.

- Type: Inter Variable for the interface, Lora Variable for page and section titles, Spline Sans Mono for hashes and contract ids. Page title 34/44px semibold, section title 28/34px, body 15 to 17px, secondary text in muted foreground. Figures are tabular.
- Colour: background #ffffff, card #ffffff, muted #f7f7f5, border #e5e5e1, primary #0f0f0f, brand #fdda24 with brand-soft #fff8d6, good #1b7a4b, warn #8f5a00, bad #b42318, each with a soft form. Nothing outside these tokens.
- Shape: 14px base radius. 22px tickets with a hairline border, 14px controls, 44px inputs, buttons of 40px and 48px. Records are tables with a 13px muted header and rows of 64 to 76px; on a phone each row becomes a stacked card.
- Pieces: `components/site.tsx` holds PageHead, SectionHead, Ticket, Steps, Records, Row, Status, Notice and Seg. Order forms and readings sit in a Ticket; a run of steps is a vertical stepper beside the card of the current step.
- Motion: press scale(0.97), colour and shadow transitions only, ring and hover states on every control.
- Pages: home, how it works, what selling costs, a round replayed, rounds, trade, agent, try it.
