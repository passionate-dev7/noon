import { EXPLORER } from '../config.ts';
import { cn } from '@/lib/utils';

const link = "relative before:absolute before:-inset-y-3 before:inset-x-0 before:content-[''] font-mono text-[13px] underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground";

export const TxLink = ({ hash }: { hash: string }) => (
  <a className={link} href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">
    tx {hash.slice(0, 8)}
  </a>
);

export const ContractLink = ({ id, children, className }: { id: string; children: string; className?: string }) => (
  <a className={cn("relative before:absolute before:-inset-y-3 before:inset-x-0 before:content-['']", 'underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground', className)} href={`${EXPLORER}/contract/${id}`} target="_blank" rel="noreferrer">
    {children}
  </a>
);
