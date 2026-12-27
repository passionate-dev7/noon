import { EXPLORER } from '../config.ts';

export const TxLink = ({ hash }: { hash: string }) => (
  <a className="hash" href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">
    tx {hash.slice(0, 8)}
  </a>
);

export const ContractLink = ({ id, children }: { id: string; children: string }) => (
  <a href={`${EXPLORER}/contract/${id}`} target="_blank" rel="noreferrer">
    {children}
  </a>
);
