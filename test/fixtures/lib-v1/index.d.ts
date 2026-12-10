export interface Client { send(msg: string): void; close(): void; }
export declare function connect(url: string, timeout?: number): Client;
export declare function format(value: string): string;
export declare function legacyHelper(): void;
export declare class Store {
  constructor(name?: string);
  get(key: string): string | undefined;
  flush(): void;
}
export declare const VERSION: string;
export declare function untouchedRemoved(): void;
