// Privacy policy, terms of use and copyright (DMCA) policy. Written to match what the site actually stores; update the
// "last updated" date and the text together whenever data handling changes.
import type { ReactNode } from 'react';
import { Link } from '../router';
import { lang, t } from '../lib/i18n';

export const LEGAL_UPDATED = 'December 3, 2026';
export const LEGAL_EMAIL = 'legal@the75.gg';
const Mail = () => <a href={`mailto:${LEGAL_EMAIL}`}>{LEGAL_EMAIL}</a>;

function Doc({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="wrap page legal">
      <h1>{title}</h1>
      <p className="muted">Last updated {LEGAL_UPDATED}</p>
      <nav className="legal-nav" aria-label={t('Legal pages')}><Link to="/privacy">{t('Privacy')}</Link> · <Link to="/terms">{t('Terms')}</Link> · <Link to="/copyright">{t('Copyright')}</Link> · <Link to="/accessibility">{t('Accessibility')}</Link> · <Link to="/credits">{t('Data credits')}</Link></nav>
      {/* Legal text stays English (the binding version); other languages get a note saying so. */}
      {lang !== 'en' && <p className="notice" lang={lang}>{t('This page is in English. The English version is the official one.')}</p>}
      <div lang="en">{children}</div>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <Doc title="Privacy policy">
      <p>the75 (“we”, “us”) is a site for building, sharing and preparing Magic: The Gathering decks at the75.gg. This policy explains what we collect, why, who else sees it, how long we keep it, and what you can do about it. We don’t sell your information, show ads, or use advertising or analytics trackers.</p>

      <h2>What we collect</h2>
      <h3>When you make an account</h3>
      <ul>
        <li><b>Email address</b>: to sign you in, confirm your address, and send password-reset and account emails. We don’t send marketing email.</li>
        <li><b>Username, bio and profile picture</b> (a card picture you choose): shown publicly on your profile and decks.</li>
        <li><b>Password</b>: stored only as a salted, one-way hash (PBKDF2-SHA-256). We can’t see or recover it.</li>
        <li><b>Google sign-in</b> (if you use it): Google’s account ID for you and your email. We don’t get your Google password, contacts or anything else.</li>
        <li><b>Passkeys</b> (if you add them): the public key, a name you give it, and when it was created and last used. The private key never leaves your device.</li>
      </ul>
      <h3>What you add</h3>
      <ul>
        <li><b>Decks</b>, with their primers, sideboard guides, descriptions and settings. Public decks can be seen by anyone; private decks only by you and the site’s administrators (for support and moderation).</li>
        <li><b>Match log</b> entries (opponents, results, notes). These are private to you.</li>
        <li><b>Likes and follows.</b> We show totals, not lists of who. Comments made before October 2026 are still stored but are not displayed on the site, and new ones can’t be added.</li>
        <li><b>Registration-sheet details</b> (first name, last name, Wizards Account), if you choose to save them. Used only to fill in your deck registration sheet; never shown to anyone else.</li>
        <li><b>Issue reports</b> you send, with the reply email you give (optional), the page you were on and your browser’s user-agent string.</li>
        <li><b>Imports</b>: if you import decks, our server sends the username or link you give us to the site you import from (Moxfield, Archidekt, MTGGoldfish, TappedOut, Scryfall or TCGplayer) to fetch the public lists.</li>
        <li><b>Screenshot imports</b>: screenshots of text decklists are read on your device and never sent to us. Screenshots of card pictures (like MTGO’s stack view or MTGGoldfish deck images) are sent through our server to Anthropic to read the cards; we don’t store the image, only the decklist you choose to save. The card names read from a picture are also sent to MetaScout to find matching tournament lists.</li>
        <li><b>the75 Desktop</b>, if you install it and link it to your account: the app reads the log files MTGO and MTG Arena write on your computer (it never reads the games’ memory or changes them) and keeps what it tracks on your computer. When linked, it sends us your tracked matches (date, event, format, your opponent’s screen name, results, play/draw, mulligans, the cards each player showed, sideboarding and your notes) and drafts (picks and packs), so they’re backed up and can appear in your decks’ match logs. These are private to you. We also store each linked computer’s name, when it was linked and last used, and a hash of its sign-in token.</li>
        <li><b>Event locator searches</b>: the ZIP code, city or location you search for. If you tap “use my location”, your browser asks your permission and shares your device location for that search only. We don’t store searches.</li>
      </ul>
      <h3>Collected automatically</h3>
      <ul>
        <li><b>Cookies</b>: a sign-in cookie named t75s that keeps you signed in for up to 60 days (we store only a hash of it), and, only while you sign in with Google, a temporary t75g cookie that lasts 10 minutes. Both are needed for the site to work, so there’s no cookie banner.</li>
        <li><b>IP addresses and sign-in attempts</b>, briefly, to stop abuse: rate-limit records (your IP address, and the email or username you typed when signing in) are deleted within about a day. To count each visitor’s view of a deck once, we keep a one-way hash of the deck and your IP for up to 90 days.</li>
        <li><b>Server logs</b> kept by our host, Cloudflare, under its retention policy, for security and debugging (they include IP address, page requested and browser type).</li>
        <li><b>Settings in your browser</b> (theme, view and sort choices, the last event name you logged) are kept in your browser’s local storage and never sent to us.</li>
      </ul>

      <h2>Who else sees data</h2>
      <p>We use a few services to run the site. Each gets only what it needs:</p>
      <ul>
        <li><b>Cloudflare</b> hosts the site and the database (United States and worldwide data centers).</li>
        <li><b>Resend</b> sends our emails (your email address and the message).</li>
        <li><b>Google</b>, if you choose Google sign-in; Google Fonts also serves the site’s fonts, so your browser asks Google for them.</li>
        <li><b>Scryfall</b> serves card images, and <b>MetaScout</b> (our tournament data, hosted on Supabase) serves meta and tournament information. Your browser loads these directly, so they see your IP address like any website you visit.</li>
        <li><b>Event locator</b>: the place you search for is sent from our server to Wizards of the Coast (event listings), Zippopotam.us, Open-Meteo and OpenStreetMap (to turn it into coordinates). Your IP address isn’t forwarded.</li>
        <li><b>Anthropic</b> reads card-picture screenshots you choose to import (the image only, from our server; your IP address isn’t forwarded).</li>
        <li><b>Deck sites you import from</b> (listed above) receive the username or link you give us, from our server.</li>
        <li><b>TCGplayer</b> and other stores only when you click a buy link.</li>
      </ul>
      <p>We don’t sell or rent personal information, and we don’t share it for advertising. We may disclose information if the law requires it, to protect the site or its users from fraud or abuse, or as part of a transfer of the site to a new owner (who would be bound by this policy).</p>

      <h2>How long we keep it</h2>
      <p>Account data and your decks stay until you delete them or your account. When you delete your account, we delete your profile, decks, match log, tracked matches and drafts, likes, follows, comments, passkeys, sessions and linked apps right away; issue reports you sent are kept for moderation but no longer linked to you. Copies in our host’s backups are removed as those backups expire.</p>

      <h2>Your choices and rights</h2>
      <ul>
        <li><b>See and download your data</b>: Settings → Your data → Download my data gives you everything stored about your account as a file.</li>
        <li><b>Correct it</b>: edit your profile, decks and registration details at any time.</li>
        <li><b>Delete it</b>: delete any deck, or your whole account (Settings → Delete account).</li>
        <li><b>Keep things private</b>: make any deck private (only you and site administrators can open it); the match log is always private.</li>
        <li><b>Sign out everywhere</b>: Settings → Your data ends every session on every device, and unlinks the75 Desktop.</li>
        <li><b>the75 Desktop</b>: Settings → the75 Desktop lists linked computers; remove one to unlink it, or delete everything it has synced.</li>
      </ul>
      <p>Depending on where you live (for example the EU, UK or California), you may have further rights, such as to object to or restrict processing, or to complain to your local data-protection authority. We process your information to provide the service you signed up for (contract), to keep the site secure (legitimate interest), and where you’ve chosen to give it (consent, for optional details). Email <Mail /> for any privacy request and we’ll answer within 30 days. We don’t “sell” or “share” personal information as California law defines those terms.</p>

      <h2>Where your data goes</h2>
      <p>the75 is run from the United States, and the services above store and process data in the United States and other countries. If you use the site from the EU, the UK or elsewhere, your information is transferred to the US so we can provide the service you asked for; our providers use safeguards such as the EU Standard Contractual Clauses for those transfers.</p>

      <h2>Children</h2>
      <p>the75 is not meant for children under 13, and we don’t knowingly collect information from them. If you believe a child under 13 has an account, email <Mail /> and we’ll delete it.</p>

      <h2>Security</h2>
      <p>Connections use HTTPS, passwords are hashed, sign-in cookies are HTTP-only and secure, and the site uses a strict content security policy. No system is perfectly secure; if we learn of a breach affecting your information, we’ll tell you as the law requires.</p>

      <h2>Changes</h2>
      <p>If we change this policy, we’ll update the date above, and for significant changes we’ll let account holders know by email or on the site before they take effect.</p>

      <h2>Contact</h2>
      <p>Questions or requests: <Mail />.</p>
    </Doc>
  );
}

export function TermsPage() {
  return (
    <Doc title="Terms of use">
      <p>These terms are an agreement between you and the75 (“we”, “us”) for using the75.gg. By using the site or making an account, you agree to them and to our <Link to="/privacy">privacy policy</Link>. If you don’t agree, please don’t use the site.</p>

      <h2>Accounts</h2>
      <ul>
        <li>You must be at least 13 years old to make an account (or older if your country requires it).</li>
        <li>Keep your sign-in details safe. You’re responsible for what happens under your account.</li>
        <li>Pick a username that isn’t offensive or impersonating someone else. We may change or reclaim usernames that break these terms.</li>
      </ul>

      <h2>Your content</h2>
      <p>You keep ownership of what you create here: deck lists, primers, sideboard guides and other text (“your content”). By making something public, you give us a worldwide, non-exclusive, royalty-free license to host, display, copy and share it on the site and in previews (for example link previews and deck images) so the service can work. Private content is used only to show it to you and, for support and moderation, to the site’s administrators. You can delete your content at any time, which ends this license for future use (copies others already made, such as a deck they copied to their own account, stay theirs).</p>
      <p>Deck lists themselves are lists of card names and are generally free for anyone to use and copy; that’s how Magic works. Other players may copy your public decks into their own accounts.</p>

      <h2>Rules</h2>
      <p>Don’t use the75 to:</p>
      <ul>
        <li>post anything illegal, hateful, harassing, sexually explicit, or that violates someone else’s rights (including copyright, see our <Link to="/copyright">copyright policy</Link>);</li>
        <li>spam, scrape at a rate that harms the site, or try to get around rate limits or access controls;</li>
        <li>break into accounts, probe for vulnerabilities without permission, or interfere with the site’s operation;</li>
        <li>impersonate other people or organizations, including Wizards of the Coast.</li>
      </ul>
      <p>We may remove content or suspend accounts that break these rules, at our discretion.</p>

      <h2>Card data, prices and odds</h2>
      <p>Card information and images come from Scryfall, prices from TCGplayer via Scryfall, and tournament results from MTGO, Melee and TopDeck.gg via MetaScout. They’re provided as-is and may be wrong or out of date, including legality and banned lists: check official sources before an event. Mana-base recommendations, cast odds, draw odds and similar tools are estimates to help you decide, not guarantees.</p>
      <p>the75 is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy. It is not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. Magic: The Gathering and its card names, art and symbols belong to Wizards of the Coast.</p>

      <h2>No warranty</h2>
      <p>The site is provided “as is” and “as available”, without warranties of any kind, express or implied, including fitness for a particular purpose. We don’t promise it will always be available or error-free, or that your content will never be lost: keep your own copy of anything important (Export and Download my data make that easy).</p>

      <h2>Limitation of liability</h2>
      <p>To the fullest extent the law allows, the75 and the people who run it aren’t liable for indirect, incidental, special, consequential or punitive damages, or for lost data, profits or tournament results, arising from your use of the site. Our total liability for any claim is limited to $50 or the amount you paid us in the past 12 months, whichever is greater. Some places don’t allow these limits, so they may not apply to you.</p>

      <h2>Ending things</h2>
      <p>You can stop using the site and delete your account at any time. We may suspend or end accounts that break these terms, or stop offering the site, with notice where reasonable.</p>

      <h2>Changes and law</h2>
      <p>We may update these terms; we’ll change the date above and, for significant changes, tell account holders before they take effect. Continuing to use the site after that means you accept the new terms. These terms are governed by the laws of the State of Florida, USA, without regard to conflict-of-law rules, except where your local consumer law gives you rights that can’t be waived.</p>

      <h2>Contact</h2>
      <p><Mail /></p>
    </Doc>
  );
}

export function CopyrightPage() {
  return (
    <Doc title="Copyright policy">
      <p>We respect copyright and respond to notices of infringement under the US Digital Millennium Copyright Act (DMCA). Card names, text and images on the site are used under the Wizards of the Coast Fan Content Policy and come from Scryfall; if you think something here infringes your copyright, send us a notice.</p>

      <h2>Sending a notice</h2>
      <p>Email <Mail /> with the subject “Copyright notice” and include:</p>
      <ol>
        <li>your physical or electronic signature;</li>
        <li>the copyrighted work you believe is infringed;</li>
        <li>the link to the material on the75 you want removed;</li>
        <li>your name, address, phone number and email;</li>
        <li>a statement that you believe in good faith the use isn’t authorized by the owner, its agent or the law;</li>
        <li>a statement, under penalty of perjury, that your notice is accurate and that you are the owner or authorized to act for the owner.</li>
      </ol>

      <h2>Counter-notices</h2>
      <p>If your content was removed and you believe that was a mistake, you can send a counter-notice to the same address with: your signature; the material removed and where it was; a statement under penalty of perjury that you believe it was removed by mistake or misidentification; your name, address and phone number; and consent to the jurisdiction of the federal court for your district (or, outside the US, any district where we may be found) and to accept service from the person who sent the notice. We may restore the material after 10–14 business days unless the complainant tells us they’ve filed a court action.</p>

      <h2>Repeat infringers</h2>
      <p>We disable the accounts of people who repeatedly infringe others’ copyrights.</p>
    </Doc>
  );
}

export function AccessibilityPage() {
  return (
    <Doc title="Accessibility">
      <p>We want everyone to be able to build, read and share decks on the75, including people who use a screen reader, a keyboard instead of a mouse, enlarged text or high zoom, or reduced motion. Our target is the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA, the standard referenced by the Americans with Disabilities Act guidance, the European Accessibility Act (EN 301 549) and similar laws.</p>

      <h2>What we do</h2>
      <ul>
        <li>Every page works with a keyboard: a “Skip to content” link comes first, focus is always visible, and pop-up windows keep focus inside them until you close them with Escape or the Close button.</li>
        <li>Buttons, links, form fields and pop-ups have names a screen reader can read out, and pages use headings and landmarks (header, main, footer) so you can jump around.</li>
        <li>Text and controls meet AA color contrast in both the dark and light themes, and nothing relies on color alone.</li>
        <li>The site reflows to a single column on narrow screens and still works with text enlarged to 200% or more, without sideways scrolling.</li>
        <li>If your device asks for reduced motion, scrolling tickers and animations stop.</li>
        <li>Card images have their card names as text, and every card is also shown as a text list (Text view, export and the registration sheet).</li>
      </ul>

      <h2>Known limitations</h2>
      <ul>
        <li>Card images show the card’s rules text as a picture. The same text is available on each card’s page and in card details.</li>
        <li>Importing a deck from a screenshot depends on reading an image; you can always paste or type a list instead.</li>
        <li>Pages and data from other sites we link to (stores, tournament sites, Scryfall) are outside our control.</li>
      </ul>
      <p>We check pages with automated accessibility tests and keyboard testing whenever we change them. We haven’t had a formal third-party audit.</p>

      <h2>Tell us about a problem</h2>
      <p>If something is hard or impossible to use, tell us and we’ll fix it or get you the information another way. Use “Report an issue” at the bottom of any page or email <Mail />. We aim to reply within 5 business days.</p>
    </Doc>
  );
}

const Ext = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

export function CreditsPage() {
  return (
    <Doc title="Data credits">
      <p>the75 is built on data and services from other people. Thank you to all of them. None of them endorse the75.</p>

      <h2>Magic: The Gathering</h2>
      <p>the75 is unofficial Fan Content permitted under the <Ext href="https://company.wizards.com/en/legal/fancontentpolicy">Fan Content Policy</Ext>. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC. Card names, rules text, art, mana symbols and the Comprehensive Rules belong to Wizards of the Coast. Card art is shown as printed, with the artist credit and copyright line intact.</p>

      <h2>Cards, images and prices</h2>
      <ul>
        <li><Ext href="https://scryfall.com">Scryfall</Ext>: card data, card images, set and mana symbols, and rulings. Scryfall data on the75 is always free to use.</li>
        <li><Ext href="https://www.tcgplayer.com">TCGplayer</Ext>: market prices, supplied through Scryfall’s card data. Buy links go to TCGplayer.</li>
      </ul>

      <h2>Japanese</h2>
      <ul>
        <li>Japanese card names and pictures from <Ext href="https://scryfall.com">Scryfall</Ext>'s Japanese printings.</li>
        <li>Kanji readings for search from <Ext href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project">KANJIDIC2</Ext>, the property of the <Ext href="https://www.edrdg.org/">Electronic Dictionary Research and Development Group</Ext>, used under the <Ext href="https://www.edrdg.org/edrdg/licence.html">Creative Commons Attribution-ShareAlike 4.0</Ext> licence. The kanji table the site serves (kj.json) is shared under the same licence.</li>
        <li>Card name readings produced with <Ext href="https://github.com/takuyaa/kuromoji.js">kuromoji.js</Ext> and its IPADIC dictionary.</li>
      </ul>
      <h2>Tournaments and meta</h2>
      <ul>
        <li>Results and decklists from <Ext href="https://www.mtgo.com/decklists">Magic Online</Ext> (Wizards of the Coast), <Ext href="https://melee.gg">Melee</Ext> and TopDeck.gg, collected by MetaScout.</li>
        <li>Data provided by <Ext href="https://topdeck.gg">TopDeck.gg</Ext>.</li>
      </ul>

      <h2>Event locator</h2>
      <ul>
        <li>Event listings from the <Ext href="https://locator.wizards.com">Wizards Store &amp; Event Locator</Ext>.</li>
        <li>US ZIP codes from <Ext href="https://www.zippopotam.us">Zippopotam.us</Ext>.</li>
        <li>Place search by <Ext href="https://open-meteo.com">Open-Meteo</Ext> geocoding, licensed under <Ext href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</Ext>, using data from <Ext href="https://www.geonames.org">GeoNames</Ext>.</li>
        <li>Place search by <Ext href="https://nominatim.openstreetmap.org">Nominatim</Ext>. Map data © <Ext href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</Ext>, available under the Open Database License.</li>
      </ul>

      <h2>Deck imports</h2>
      <p>When you ask, the75 fetches your public decks from <Ext href="https://moxfield.com">Moxfield</Ext>, <Ext href="https://archidekt.com">Archidekt</Ext>, <Ext href="https://www.mtggoldfish.com">MTGGoldfish</Ext>, <Ext href="https://tappedout.net">TappedOut</Ext> and <Ext href="https://www.tcgplayer.com">TCGplayer</Ext>. Those decks and their sites belong to their owners.</p>

      <h2>Other</h2>
      <ul>
        <li>Screenshot card reading by <Ext href="https://www.anthropic.com">Anthropic</Ext>’s Claude.</li>
        <li>Fonts: Archivo and JetBrains Mono, from <Ext href="https://fonts.google.com">Google Fonts</Ext> under the SIL Open Font License.</li>
      </ul>
      <p>If you run one of these services and want the credit worded differently, email <Mail />.</p>
    </Doc>
  );
}
