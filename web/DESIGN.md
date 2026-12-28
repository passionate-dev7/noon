# Noon, design

**A pole in the sun, on real UTC.** The home page is one field of yellow with a sun, a pole and its shadow. The visitor drags the hour: the sun moves, the shadow shortens towards noon, the field turns dark at night, and the line below says what the auction accepts at that hour. The four phase times are read from the same constants the test compares with the deployed contract.

- Type: Familjen Grotesk for everything, 400 to 700. Spline Sans Mono only for hashes and contract ids. Display clamp(44px, 7vw, 104px), tracking -0.04em, leading 0.94. Text 17px/1.55. Figures tabular.
- Colour: sun #ffd21f (whole fields, never an accent stripe), sunlit #ffe36b, ink #17130a, ground #ffffff, tone #f3f2ec, muted #5d574a, euro #1c57d9, dollar #0f7a4c, bad #b3261e. Sun never carries text on white.
- Shape: circles and full rounds. Buttons are pills, surfaces 24px. No outlines, no shadows: surfaces separate by tone or by a field of sun.
- Space: 4px base. Sections 120px to 160px apart on desktop, 72px on a phone. One wrap of 1200px with 24px margins.
- Motion: --ease-out cubic-bezier(0.23, 1, 0.32, 1). Press scale(0.97) 140ms. Pages crossfade 180ms. One authored moment: the sun rises and stops at the current time, once.
- Pages: home, how it works, what selling costs, a round replayed, rounds, trade, agent, try it.
