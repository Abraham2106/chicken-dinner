import type { LinkPayments } from '../../link-payments/src/index.ts';
import type { Origin } from './invite.ts';
export interface ApprovalInput { readonly counterparty: string; readonly amountUsd: number; readonly description: string }
export interface PaymentResult { readonly status: 'approved'|'denied'|'pending'; readonly ref: string; readonly origin: Origin }
export interface AutoPayment { readonly counterparty:string; readonly amountUsd:number; readonly reason:string; readonly origin: 'simulated'; readonly ref: string }
export interface PaymentsPort { requestApproval(input: ApprovalInput): Promise<PaymentResult>; recordAutoPayment(input: Omit<ApprovalInput,'description'> & {readonly reason:string}): Promise<AutoPayment> }
function paymentContext(description: string): string {
  const context = `Compra solicitada: ${description}. El anfitrión registró esta petición para revisión y aprobación humana en Link.`;
  return context.length >= 100 ? context : `${context} ${'El pago requiere aprobación humana. '.repeat(4)}`.slice(0, 140);
}
export function createMemoryPaymentsPort(decide: (input: ApprovalInput) => PaymentResult['status'] = () => 'pending', prefix = ''): PaymentsPort {
  let id=0; const ledger: AutoPayment[]=[];
  return { async requestApproval(input) { return {status:decide(input),ref:`${prefix}approval-${++id}`,origin:'simulated'}; }, async recordAutoPayment(input) { const entry={...input,ref:`${prefix}auto-${++id}`,origin:'simulated' as const}; ledger.push(entry); return entry; } };
}
export function createLinkPaymentsAdapter(client: LinkPayments, test = true): PaymentsPort {
  let id=0;
  return {
    async requestApproval(input) {
      const request=await client.create({merchant:{name:input.counterparty,url:input.counterparty.startsWith('https://')?input.counterparty:'https://standing.invalid'},amountCents:Math.round(input.amountUsd*100),currency:'usd',context:paymentContext(input.description),test});
      return {status:request.status==='approved'||request.status==='completed'?'approved':request.status==='declined'?'denied':'pending',ref:request.id,origin:test?'simulated':'real'};
    },
    async recordAutoPayment(input) { return {...input,ref:`simulated-${++id}`,origin:'simulated'}; },
  };
}
