# VestMarket

Carlos Adrian Vizarreta Checya (@vizarreta) | Cardano DevX Hackathon

Grant recipients can sell their remaining claim rights for ADA. A buyer receives a transferable NFT and can withdraw funds on the original schedule.

[Project README and Preprod status](../vestmarket/README.md) | [Business pitch](../vestmarket/VestMarket-Pitch.pdf) | [Protocol](../vestmarket/spec/vestmarket.md)

## [Try the interactive demo on Vercel](https://vestmarket-vestmarket.vercel.app/demo.html)

Explore the marketplace without a wallet. Open an offer, simulate a purchase, then visit **My positions** to see the release schedule and available balance. Switch between English, Spanish and Brazilian Portuguese in the header.

The hosted demo uses simulated assets and saves activity in your browser. It does not submit transactions to Cardano.

### Verified on Cardano Preprod

In a separate two-wallet test, the seller locked 10 tADA and sold the claim right for 6 tADA. At maturity, the buyer withdrew 10 tADA and retained the NFT.

[Deployment manifest](../vestmarket/blueprint/deployments.preprod.json) | [Transaction report](../vestmarket/blueprint/e2e.preprod.json) | [Final withdrawal on Cardanoscan](https://preprod.cardanoscan.io/transaction/5a1ff221e3d18506455a0a4a333a83a3595b2628a830f398a0ecc64fd9c33c3b)

## Run locally

From the repository root, use Node.js 24, npm, Just and Aiken v1.1.24.

~~~sh
just build
just test
just frontend
~~~

Open http://127.0.0.1:3000/demo.html for simulation or /index.html for the wallet interface. Supply DEMETER_API_KEY externally for Preprod. See the [environment template](../vestmarket/.env.example) and [deployment guide](../vestmarket/spec/preprod-runbook.md). A dry-run manifest does not establish a live deployment.

The hackathon work is in vestmarket/ starting at commit 2e66264 (cardano-init). The shared Git history includes two older, unrelated Flask and dashboard commits. Those projects are outside this submission.
