/** Every address of the site. The build writes one HTML file for each, with its own title. */
export const PAGES = [
  { path: '/', title: 'Noon: one price for the euro, every noon', description: 'A daily auction for euros and dollars on Stellar testnet. Every order trades at one price, set at 12:00 UTC.' },
  { path: '/how-it-works', title: 'How the auction works · Noon', description: 'Orders, sealed orders, makers and one price: what happens at each hour of the day.' },
  { path: '/cost', title: 'What selling euros costs · Noon', description: 'Pick a size and read what it loses on Stellar mainnet right now.' },
  { path: '/replay', title: 'The 100,000 euro round · Noon', description: 'A recorded testnet round, step by step: sealed, opened, three bids, one price.' },
  { path: '/rounds', title: 'Rounds · Noon', description: 'The round that is running and the last one that traded, read from testnet.' },
  { path: '/trade', title: 'Trade · Noon', description: 'Send an open or a sealed order to the auction with a testnet wallet.' },
  { path: '/agent', title: 'Let an agent sell · Noon', description: 'Give an agent key a cap and a lowest price. The contract refuses everything else.' },
  { path: '/try', title: 'Try it · Noon', description: 'Play a whole round in your browser with throwaway testnet accounts.' },
];
