import { connect, format, legacyHelper, Store, VERSION } from 'acme-lib';

const client = connect('wss://example.test');
client.send(format('hello'));
client.close();

legacyHelper();

const store = new Store();
store.get('a');
store.flush();

console.log(VERSION);
