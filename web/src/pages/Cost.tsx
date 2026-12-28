import { Depth } from '../components/Depth.tsx';

export function Cost() {
  return (
    <>
      <div className="lead">
        <h1>What selling euros costs right now</h1>
        <p>Pick how many EURC to turn into USDC on Stellar mainnet. Read live, nothing is signed or sent.</p>
      </div>
      <Depth />
    </>
  );
}
