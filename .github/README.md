# VestMarket

Carlos Adrian Vizarreta Checya (@vizarreta) | Cardano DevX Hackathon

Grant recipients can sell their remaining claim rights for ADA. A buyer receives a transferable NFT and can withdraw funds on the original schedule.

[Project README and Preprod status](../vestmarket/README.md) | [Business pitch](../vestmarket/VestMarket-Pitch.pdf) | [Protocol](../vestmarket/spec/vestmarket.md)

From the repository root, use Node.js 24, npm, Just and Aiken v1.1.24.

~~~sh
just build
just test
just frontend
~~~

Open http://127.0.0.1:3000/demo.html for simulation or /index.html for the wallet interface. Supply DEMETER_API_KEY externally for Preprod. See the [environment template](../vestmarket/.env.example) and [deployment guide](../vestmarket/spec/preprod-runbook.md). A dry-run manifest does not establish a live deployment.

The hackathon work is in vestmarket/ starting at commit 2e66264 (cardano-init). The shared Git history includes two older, unrelated Flask and dashboard commits. Those projects are outside this submission.
