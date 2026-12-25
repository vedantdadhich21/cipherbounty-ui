// Hand-curated ABI subsets for the BSC testnet tokens used by the funding pipeline.
//
// cUSDCMock (confidential wrapper, proxy 0xbD875FBC6048461f703691793049Da082CeF9e78 on chain 97):
//   verified implementation 0xc2200ccdB8900A7678F0223528536332c2496795, match "exact_match"
//   (OpenZeppelin confidential-contracts 0.5.3). Entries below are copied verbatim from the
//   Sourcify v2 ABI response fetched 2026-12-25:
//   https://sourcify.dev/server/v2/contract/97/0xc2200ccdB8900A7678F0223528536332c2496795?fields=abi
//
// USDCMock (underlying mock ERC-20, 6 decimals, 0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC on chain 97):
//   standard ERC-20 reads plus the open `mint(address,uint256)` faucet used by the operator runbook.
//
// The local MockConfidentialToken ABI is generated from the Hardhat artifact (see MockConfidentialToken.ts).

export const cusdcWrapperAbi = [
  {
    name: 'ConfidentialTransfer',
    type: 'event',
    inputs: [
      { name: 'from', type: 'address', indexed: true, internalType: 'address' },
      { name: 'to', type: 'address', indexed: true, internalType: 'address' },
      { name: 'amount', type: 'bytes32', indexed: true, internalType: 'euint64' },
    ],
    anonymous: false,
  },
  {
    name: 'Wrap',
    type: 'event',
    inputs: [
      { name: 'to', type: 'address', indexed: true, internalType: 'address' },
      { name: 'roundedAmount', type: 'uint256', indexed: false, internalType: 'uint256' },
      { name: 'encryptedWrappedAmount', type: 'bytes32', indexed: false, internalType: 'euint64' },
    ],
    anonymous: false,
  },
  {
    name: 'confidentialBalanceOf',
    type: 'function',
    inputs: [{ name: 'account', type: 'address', internalType: 'address' }],
    outputs: [{ name: '', type: 'bytes32', internalType: 'euint64' }],
    stateMutability: 'view',
  },
  {
    name: 'confidentialTotalSupply',
    type: 'function',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32', internalType: 'euint64' }],
    stateMutability: 'view',
  },
  {
    name: 'confidentialTransferAndCall',
    type: 'function',
    inputs: [
      { name: 'to', type: 'address', internalType: 'address' },
      { name: 'encryptedAmount', type: 'bytes32', internalType: 'externalEuint64' },
      { name: 'inputProof', type: 'bytes', internalType: 'bytes' },
      { name: 'data', type: 'bytes', internalType: 'bytes' },
    ],
    outputs: [{ name: 'transferred', type: 'bytes32', internalType: 'euint64' }],
    stateMutability: 'nonpayable',
  },
  {
    name: 'decimals',
    type: 'function',
    inputs: [],
    outputs: [{ name: '', type: 'uint8', internalType: 'uint8' }],
    stateMutability: 'view',
  },
  {
    name: 'symbol',
    type: 'function',
    inputs: [],
    outputs: [{ name: '', type: 'string', internalType: 'string' }],
    stateMutability: 'view',
  },
  {
    name: 'underlying',
    type: 'function',
    inputs: [],
    outputs: [{ name: '', type: 'address', internalType: 'address' }],
    stateMutability: 'view',
  },
  {
    name: 'wrap',
    type: 'function',
    inputs: [
      { name: 'to', type: 'address', internalType: 'address' },
      { name: 'amount', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bytes32', internalType: 'euint64' }],
    stateMutability: 'nonpayable',
  },
] as const

export const usdcMockAbi = [
  {
    name: 'allowance',
    type: 'function',
    inputs: [
      { name: 'owner', type: 'address', internalType: 'address' },
      { name: 'spender', type: 'address', internalType: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'approve',
    type: 'function',
    inputs: [
      { name: 'spender', type: 'address', internalType: 'address' },
      { name: 'value', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool', internalType: 'bool' }],
    stateMutability: 'nonpayable',
  },
  {
    name: 'balanceOf',
    type: 'function',
    inputs: [{ name: 'account', type: 'address', internalType: 'address' }],
    outputs: [{ name: '', type: 'uint256', internalType: 'uint256' }],
    stateMutability: 'view',
  },
  {
    name: 'decimals',
    type: 'function',
    inputs: [],
    outputs: [{ name: '', type: 'uint8', internalType: 'uint8' }],
    stateMutability: 'view',
  },
  {
    name: 'mint',
    type: 'function',
    inputs: [
      { name: 'to', type: 'address', internalType: 'address' },
      { name: 'amount', type: 'uint256', internalType: 'uint256' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    name: 'symbol',
    type: 'function',
    inputs: [],
    outputs: [{ name: '', type: 'string', internalType: 'string' }],
    stateMutability: 'view',
  },
] as const
