import { Depth } from '../components/Depth.tsx';
import { PageHead } from '../components/site.tsx';

export function Cost() {
  return (
    <>
      <PageHead title="What selling euros costs right now">Pick how many EURC to turn into USDC on Stellar mainnet. Read live, nothing is signed or sent.</PageHead>
      <Depth />
    </>
  );
}
