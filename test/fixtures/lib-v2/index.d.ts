export interface Client { send(msg: string | Uint8Array): void; }
export declare function connect(url: string, options: { timeout?: number }): Client;
export declare function format(value: string, locale?: string): string;
export declare class Store {
  constructor(name: string);
  get(key: string): string | undefined;
}
export declare const VERSION: string;
export declare function brandNew(): void;
