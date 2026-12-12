---
title: Knightsky
---
I just finished my first quarter at UCSD as a MS student in the CSE department. I had the pleasure of taking [Thomas Powell's]([https://bsky.app/profile/tpowell.bsky.social](https://bsky.app/profile/tpowell.bsky.social)) CSE 210 Software Engineering course. My team and I developed a decentralized chess application called [Knightsky](https://knightsky.app). Try it out! You can sign in with your atproto DID (like a Bluesky handle) and send invite links to other handles! There's also local multiplayer and a bot game.

Shoutout to my teammates whose made this possible. Some of them are pictured below.[^1] It was a great quarter, and a pleasure working with them. You can check out the codebase [here]([Bros-Writing-Code/knightsky: AT Protocol Client-Side Chess Application](https://github.com/Bros-Writing-Code/knightsky)). 

![[IMG_2625.jpg]]

The most interesting thing about the app is that it's fully client side, and there's no game server. Players communicate moves to each other by writing to their own PDS's. They open a Jetstream WebSocket to listen to their opponent's moves. The advantage here is that players can own their game data, and it's free for us to host since we don't have to run a backend server. The disadvantage is that if two clients were to disagree about a game state, there's no way to resolve the dispute without a trusted third party. It's just your word against mine, essentially.

Feel free to check it out!

[^1]: To be clear, my teammates are a subset of the people in the photo.
