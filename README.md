# Table Games

The homepage is the game selector. Open **Chess**, **Four in a Row**, or **Battleships** from the table. Each game has a **Return to Game Select** link.

A browser chess game for two people. Click **Create room** and share the six-character code. Your friend opens the same site, clicks **Join room**, and enters the code. The host plays White and the guest plays Black. You can also share a direct invite link or play on one device.

In **Four in a Row**, drop a disc into a column and connect four across, down, or diagonally. Play on one device, use a room code, or face the bot.

In **Battleships**, tap starting squares to place five ships or choose **Randomise fleet**. Before locking in, select any ship to move or rotate it. Click **Fleet ready** to lock in the layout. Each player fires one shot per turn. Sink the opponent’s fleet to win. Room messages carry readiness and shot results. Each fleet layout stays in the browser that owns it.

For a solo game, choose **Play vs bot** and select **Easy**, **Medium**, or **Hard**. Bot moves are calculated in your browser.

Choose **Time per player** before starting a game. The options are **Untimed**, **3 minutes**, **5 minutes**, and **10 minutes**. Each player gets the full amount, and only the active player's clock runs. Running out of time loses the game. The host sets the time for an online room. Online clocks pause when the players disconnect and resume when they reconnect. In Battleships, the clocks start after both fleets are ready. A rematch resets both clocks to the selected limit.

Use **Sound off** to turn on wooden move sounds. After playing a friend or the bot, choose **Swap colours** to start the next game with the opposite side. In an online game, the other player accepts the swap.

**Quick chat** is available during online matches in all three games. Choose a preset message such as **Great move!** or **Good game!**. A new match starts with an empty chat.

## Arcade leaderboard

After a win, choose **Post score** and enter a public arcade name. Each game has a shared top ten on the selector. A win in fewer moves scores more in Four in a Row and in Chess checkmates. Battleships awards more points for sinking the fleet in fewer shots. Wins on time and Chess resignations earn 300 points.

GitHub Pages hosts the game screens. The public score endpoint runs as a Vercel function at `api/leaderboard.js`. It calculates the points and stores each game's scores in a private Blob store connected to the Vercel project.

The game validates legal moves, including castling, en passant and promotion. It detects checkmate, stalemate, insufficient material, threefold repetition and the fifty-move draw. Move history can be copied as PGN.

## Publish to GitHub Pages

Put the contents of this folder at the root of a GitHub repository. In **Settings → Pages**, select **Deploy from a branch**, choose the default branch and **/ (root)**, then click **Save**. GitHub displays the public game URL when deployment finishes. [GitHub Pages publishing documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

For local development, run `python -m http.server 8000` from this folder and open `http://localhost:8000/`.

## Multiplayer

GitHub Pages serves the static app. The browsers exchange game state over WebRTC using PeerJS Cloud for signaling and relay when available. Both players need a network that permits WebRTC. After refreshing, use the same tab to keep your seat and resume the game. Share the code or invite link with the friend you want to play.

`room.mjs` provides code generation, joining, and reconnecting. Each game gives `RoomLink` its own game ID and handles its own moves and game state.

`clock.mjs` provides the clock used by all three games. `match-tools.mjs` supplies the reusable clock display, time and difficulty pickers, and bot turn scheduler used by Four in a Row and Battleships. Each game supplies its own bot strategy.

The rules engine is [chess.js 1.4.0](https://github.com/jhlywa/chess.js/tree/v1.4.0). Multiplayer uses [PeerJS 1.5.5](https://github.com/peers/peerjs/tree/v1.5.5). Their license files are included in `vendor/`.

## Artwork

The chess pieces use a transparent [WebP sprite](assets/staunton-pieces.webp) created with built-in ImageGen. The board and walnut frame are styled in CSS.

Generation prompt

> Use case: product-mockup. Asset: one transparent chess-piece sprite atlas for an overhead browser chess game. Exactly 12 isolated pieces in a perfectly evenly spaced 4-column by 3-row invisible grid, preferably landscape 4:3 so the cells are square. Exact order left to right: row 1 ivory king, ivory queen, ebony king, ebony queen; row 2 ivory rook, ivory bishop, ebony rook, ebony bishop; row 3 ivory knight, ivory pawn, ebony knight, ebony pawn. Use recognizable classic Staunton designs: king with a cross finial, queen with a crenellated crown, rook a castle turret, bishop a diagonal slit, knight a horse's head in side profile facing left, pawn a simple round head. Render actual three-dimensional turned pieces with round bases, warm polished cream maple and deep near-black espresso wood with warm edge highlights. Friendly readable silhouettes and pronounced dimensional shading. View every piece from the same steep, slightly tilted overhead camera, high enough to show the tops and circular bases while retaining recognizable profiles. Soft upper-left studio light. Center each piece within its cell, leave at least 13% clear padding on every side, keep each piece wholly inside its cell, and use consistent relative scale. Taller pieces fill more of their cell than pawns. Truly transparent background between and around pieces, no grid lines, no text, no boards or platforms, no visible floor, no detached background shadows.

The selector uses an [oak tabletop texture](assets/oak-table.webp) created with built-in ImageGen.

Oak generation prompt

> Use case: product-mockup. Asset type: full-bleed website background texture. Create an overhead, orthographic photograph of a large honey-oak tabletop for a tabletop game selection screen. Wide landscape framing, horizontally laid full-width oak planks with fine naturally varied grain, few small subtle knots, lightly oiled satin surface and gentle warm light from the upper left. Natural medium honey and toasted caramel oak with enough contrast to see the grain. Make the grain gently visible in the middle where dark game boxes will overlay and keep all edges usable at mobile crops. The frame contains only the flat continuous oak surface, seen directly down. No objects, no game pieces, no boxes, no tabletop edge, no room background, no lettering, no illustrations, no corner vignette or staged spotlight.
