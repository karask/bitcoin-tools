import { describe, it, expect } from 'vitest';
import { describeForeign, type ForeignKind } from '../src/lib/foreign';
import { decodeAddress } from '../src/lib/address';

const CASES: [string, ForeignKind][] = [
  ['ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9', 'other-coin'],
  ['addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp', 'other-coin'],
  ['0x742d35Cc6634C0532925a3b844Bc454e4438f44e', 'ethereum'],
  ['bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a', 'bitcoin-cash'],
  ['qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a', 'bitcoin-cash'],
  ['sp1qqgste7k9hx0qftg6qmwlkqtwuy6cycyavzmzj85c6qdfhjdpdjtdgqjuexzk6murw56suy3e0rd2cgqvycxttddwsvgxe2usfpxumr70xc9pkqwv', 'silent-payment'],
  ['lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6', 'lightning-invoice'],
  ['lightning:LNBC20U1P3Y0X3HPP5743K2G0FSQQXJ7N8QZUHNS5GMKK4DJEEJK3WKP64PPEVGEKVC0JSDQCVE5KZAR2V9NR5GPQD4HKUETESP5EZ2G297', 'lightning-invoice'],
  ['lno1pqps7sjqpgtyzm3qv4uxzmtsd3jjqer9wd3hy6tsw35k7msjzfpy7nz5yqcnygrfdej82um5wf5k2uckyypwa3eyt44h6txtxquqh7lz5djge4afgfjn7k4rgrkuag0jsd5xvxg', 'bolt12'],
  ['LNURL1DP68GURN8GHJ7UM9WFMXJCM99E3K7MF0V9CXJ0M385EKVCENXC6R2C35XVUKXEFCV5MKVV34X5EKZD3EV56NYD3HXQURZEPEXEJXXEPNXSCRVWFNV9NXZCN9XQ6XYEFHVGCXXCMYXYMNSERXFQ5FNS', 'lnurl'],
  ['satoshi@example.com', 'lightning-address'],
  ['xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8', 'xpub'],
  ['xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi', 'private-key'],
  ['5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ', 'private-key'],
  ['KwdMAjGmerYanjeui5SHS7JkmpZvVipYvB2LJGU1ZxJwYvP98617', 'private-key'],
  ['abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', 'seed'],
  ['f4184fc596403b9d638783cf57adfe4c75c605f6356fbc91338530e9831e9e16', 'txid'],
  ['0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'pubkey'],
  ['cHNidP8BAHUCAAAAASaBcTce3/KF6Tet7qSze3gADAVmy7OtZGQXE8pCFxv2AAAAAAD+////AtPf9QUAAAAAGXapFNDFmQPFusKGh2DpD9UhpGZap2UgiKwA', 'psbt'],
];

describe('things that are not an address', () => {
  it.each(CASES)('%s → %s', (raw, kind) => {
    expect(describeForeign(raw)?.kind).toBe(kind);
    const r = decodeAddress(raw);
    expect(r.valid).toBe(false);
    if (!r.valid) expect(r.error).toBe(describeForeign(raw)!.title + '.');
  });
  it('secrets come with a clear warning', () => {
    for (const [raw, kind] of CASES) if (kind === 'seed' || kind === 'private-key') expect(describeForeign(raw)!.hint).toMatch(/Never type or paste it into any website/);
  });
});

describe('real and mistyped addresses are left to the address decoder', () => {
  it.each([
    '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy', 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn', 'n1ZCYg9YXtB5XCZazLxSmPDa8iwJRZHhGx',
    '2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ', 'bc1qar0srrr7xfkvy51643lydnw9re59gtzzwf5mdq',
    'bcrt1qs758ursh4q9z627kt3pp5yysm78ddny6txaqgw', 'bc1pfeessrawgf', 'bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=1', 'hello world', '',
  ])('%s', (raw) => expect(describeForeign(raw)).toBeNull());
});
