# Chess Room

A browser chess game for two people. Create a room, copy the invite link, and have your friend open it. The host plays White and the guest plays Black. You can also play on one device.

The game validates legal moves, including castling, en passant and promotion. It detects checkmate, stalemate, insufficient material, threefold repetition and the fifty-move draw. Move history can be copied as PGN.

## Publish to GitHub Pages

Put the contents of this folder at the root of a GitHub repository. In **Settings → Pages**, select **Deploy from a branch**, choose the default branch and **/ (root)**, then click **Save**. GitHub displays the public game URL when deployment finishes. [GitHub Pages publishing documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

For local development, run `python -m http.server 8000` from this folder and open `http://localhost:8000/`.

## Multiplayer

GitHub Pages serves the static app. The browsers exchange game state over WebRTC using PeerJS Cloud for signaling and relay when available. Both players need a network that permits WebRTC. The host tab stores the game for its current browser session. After refreshing, use the same tab to keep your seat and resume the game. The invite link grants access to the room, so share it with your opponent.

The rules engine is [chess.js 1.4.0](https://github.com/jhlywa/chess.js/tree/v1.4.0). Multiplayer uses [PeerJS 1.5.5](https://github.com/peers/peerjs/tree/v1.5.5). Their license files are included in `vendor/`.
