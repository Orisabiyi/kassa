import { Link } from "react-router";
import { Footer } from "../components/footer";
import { CopyButton } from "../components/code-block";
import { INSTALL_COMMAND, NPM_URL, REPO_URL } from "../config";

const steps = [
  {
    title: "List how customers can pay",
    body: "Group your gateways by method and currency. Show Card, Bank transfer or USSD, not a company name.",
  },
  {
    title: "Create the payment",
    body: "One call opens a checkout on the gateway the customer picked. A repeated key returns the same checkout.",
  },
  {
    title: "Customer pays",
    body: "They pay on the gateway's hosted page. No card data touches your server.",
  },
  {
    title: "Verify and fulfil",
    body: "Check the webhook signature, match the amount, then mark the order paid.",
  },
];

const methods = [
  { name: "Card", body: "Instant card payments on the customer's bank." },
  { name: "Bank transfer", body: "A one-off transfer from their banking app." },
  { name: "USSD", body: "A payment menu on any phone." },
  { name: "Mobile money", body: "The wallet they already use every day." },
];

const safety = [
  {
    title: "Idempotency, checked",
    body: "Every result is stored and fingerprinted. A double click cannot make two checkouts, and a reused key with new details is refused.",
  },
  {
    title: "Webhooks you can trust",
    body: "Signatures are checked over the raw body in constant time. Stale Stripe and Bachs timestamps are rejected.",
  },
  {
    title: "The amount you expect",
    body: "Pass the order amount to verifyPayment. A successful payment for any other amount raises AmountMismatchError.",
  },
  {
    title: "No runtime dependencies",
    body: "Only fetch and Web Crypto. The same code runs on Node, Bun, Deno, Cloudflare Workers and edge functions.",
  },
];

function SampleCode() {
  return (
    <pre className="sample-code" aria-label="Example Kassa code">
      <code>
        <span className="c">{"// One interface for every gateway"}</span>
        {"\n"}
        <span className="k">import</span> {"{ "}
        <span className="f">Kassa</span>
        {", "}
        <span className="f">PaystackGateway</span>
        {" } "}
        <span className="k">from</span> <span className="s">"@kassajs/core"</span>;{"\n\n"}
        <span className="k">const</span> kassa = <span className="k">new</span> <span className="f">Kassa</span>
        {"({\n  gateways: [\n    "}
        <span className="k">new</span> <span className="f">PaystackGateway</span>
        {"({\n      secretKey: process.env."}
        <span className="p">PAYSTACK_SECRET_KEY</span>
        {"!,\n    }),\n  ],\n});\n\n"}
        <span className="k">const</span> payment = <span className="k">await</span> kassa.
        <span className="f">createPayment</span>
        {"({\n  idempotencyKey: "}
        <span className="s">{"`order_${order.id}`"}</span>
        {",\n  gateway: "}
        <span className="s">"paystack"</span>
        {",\n  money: { amount: 500000, currency: "}
        <span className="s">"NGN"</span>
        {" },\n  customer: { email: "}
        <span className="s">"ada@example.com"</span>
        {" },\n  callbackUrl: "}
        <span className="s">"https://shop.example.com/paid"</span>
        {",\n});\n\n"}
        <span className="k">return</span> payment.checkout.url; <span className="c">{"// send them here"}</span>
      </code>
    </pre>
  );
}

export function Home() {
  return (
    <div className="home">
      <main>
        <section className="hero">
          <div className="hero-inner">
            <div className="hero-copy">
              <h1>One checkout for every market.</h1>
              <p className="hero-sub">
                One TypeScript API for the payment gateways your customers already use. Hosted
                checkout, verified webhooks, safe retries.
              </p>
              <div className="hero-actions">
                <Link to="/docs/get-started" className="button button-paper">
                  Get started
                </Link>
                <Link to="/docs/concepts/how-kassa-works" className="button button-outline-light">
                  Read the docs
                </Link>
              </div>
              <p className="hero-meta">MIT licensed. Node, Bun, Deno and edge runtimes.</p>
            </div>

            <div className="hero-panel">
              <div className="install-row">
                <span className="install-prompt" aria-hidden="true">
                  $
                </span>
                <code>{INSTALL_COMMAND}</code>
                <CopyButton text={INSTALL_COMMAND} label="Copy" />
              </div>
              <div className="hero-code">
                <SampleCode />
              </div>
            </div>
          </div>
        </section>

        <section className="steps-section">
          <div className="section-head">
            <h2>A checkout in four steps</h2>
            <p>
              Kassa decides where the checkout opens. Your server keeps the secret keys and the
              order state.
            </p>
          </div>

          <ol className="steps-list">
            {steps.map((step, index) => (
              <li key={step.title}>
                <span className="step-number">{String(index + 1).padStart(2, "0")}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="methods-section">
          <div className="methods-inner">
          <div className="methods-head">
            <h2>Every way your customers pay.</h2>
            <p>
              Cards, bank transfer, USSD and mobile money. The customer picks the method, and Kassa
              opens it on a gateway that supports it.
            </p>
          </div>

          <div className="methods-grid">
            {methods.map((method) => (
              <div key={method.name} className="method">
                <h3>{method.name}</h3>
                <p>{method.body}</p>
              </div>
            ))}
          </div>

          <div className="methods-note">
            <p>
              Gateways are added all the time, one market at a time. The current list lives in the
              docs.
            </p>
            <Link to="/docs/gateways" className="text-link">
              Browse the gateways
            </Link>
          </div>
          </div>
        </section>

        <section className="safety-section">
          <div className="safety-copy">
            <h2>Safe by default</h2>
            <p className="safety-lead">
              The parts that are easy to get wrong are handled once, in the core, for every
              gateway.
            </p>
            <p className="safety-body">
              Payments move real money, so Kassa does not trust a redirect alone. It checks
              signatures, matches amounts and remembers what it already created.
            </p>
            <Link to="/docs/guides/idempotency" className="text-link">
              How idempotency works
            </Link>
          </div>

          <dl className="safety-grid">
            {safety.map((item) => (
              <div key={item.title} className="safety-item">
                <dt>{item.title}</dt>
                <dd>{item.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="confirm-section">
          <div className="confirm-copy">
            <h2>Webhooks and a second check</h2>
            <p>
              Handle the webhook as the source of truth, then verify the payment when the customer
              returns. Both paths end in the same status and amount.
            </p>
            <Link to="/docs/guides/webhooks" className="text-link">
              Read the webhook guide
            </Link>
          </div>

          <div className="confirm-code">
            <pre className="sample-code" aria-label="Example webhook handler">
              <code>
                <span className="k">const</span> event = <span className="k">await</span> kassa.
                <span className="f">handleWebhook</span>
                {"(\n  "}
                <span className="s">"paystack"</span>
                {",\n  rawBody,\n  headers\n);\n\n"}
                <span className="k">if</span> (event.type === <span className="s">"payment.succeeded"</span>) {"{\n  "}
                <span className="k">await</span> <span className="f">fulfil</span>
                {"(event.reference, event.money);\n}"}
              </code>
            </pre>
          </div>
        </section>

        <section className="cta-section">
          <div className="cta-inner">
            <h2>Start with a sandbox key.</h2>
            <p>
              Install the package, add your test keys, and take a payment end to end before you
              switch to live keys.
            </p>
            <div className="cta-actions">
              <Link to="/docs/get-started" className="button button-dark">
                Get started
              </Link>
              <a href={REPO_URL} target="_blank" rel="noreferrer" className="button button-outline-dark">
                View on GitHub
              </a>
            </div>
            <div className="install-row install-row-cta">
              <span className="install-prompt" aria-hidden="true">
                $
              </span>
              <code>{INSTALL_COMMAND}</code>
              <CopyButton text={INSTALL_COMMAND} label="Copy" />
            </div>
            <p className="cta-note">
              Also on <a href={NPM_URL} target="_blank" rel="noreferrer">npm</a> as{" "}
              <code>@kassajs/core</code>.
            </p>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
