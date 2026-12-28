# Midnight-ai

**A bilingual, dialogue-first werewolf game where every player gets a voice.**

Midnight-ai brings human players and configurable AI seats together in a suspenseful, shared group chat. Each participant creates and submits their own fictional persona card. Persona details are public; faction roles stay secret. Debate, night actions, anonymous votes, and farewells move the story forward until the final two players share the win.

<!-- project-film:start -->

## 90-second project film

<a href=".github/media/promo.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset=".github/media/poster.png">
    <img src=".github/media/preview.gif" alt="Midnight-ai · 90-second project film" width="960">
  </picture>
</a>

[Watch the full film](.github/media/promo.mp4) · [Poster](.github/media/poster.png) · [Chinese captions](.github/media/captions.vtt) · [Editable source](.github/media/promo-source.zip)

90 seconds · 1080p · Original score · Chinese-language film. Concept demonstrations use labeled sample data.

<!-- project-film:end -->

## Highlights

- Play in Chinese or English.
- Set up 5–12 seats, including one or more human-controlled seats. Assign a role to yourself or an AI seat, or let the game deal roles.
- Fill in a participant-submitted persona: name, age, zodiac sign, MBTI, occupation, background, motive, speaking style, and values. Other players can inspect these public cards.
- Take turns in two lively daytime group-chat rounds, act at night according to role, vote anonymously, and give a public farewell after a daytime elimination.
- Keep hidden roles private, with pack information visible to fellow werewolves. Score public participation and proof-themed debate separately from elimination.
- Start with role-aware offline simulated players, or configure AI seats to call compatible model providers. Failed and timed-out model requests fall back to a local simulation.
- Follow the in-game tutorial and expanded game guide.

“Prove you are human” is a fictional debate theme. The game does not verify real-world identity or determine whether a participant is human or AI.

## Requirements

- Node.js 20 or later
- npm (included with Node.js)

## Run locally

```sh
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). For automatic restart while editing, run `npm run dev`. No API key is needed for the offline simulated-player mode.

## Connect AI providers

Configure model credentials on the server through environment variables. Never put API keys in browser code or commit them to the repository. Each configured provider and model appears in the game’s AI-seat settings.

An OpenAI-compatible service can use either Chat Completions or Responses. For example, in a POSIX shell: substitute your own endpoint, model, and secret in the local shell session before starting the server.

```sh
export MIDNIGHT_COMPATIBLE_API_KEY='your-secret'
export MIDNIGHT_COMPATIBLE_MODEL='your-model-id'
export MIDNIGHT_COMPATIBLE_BASE_URL='https://your-provider.example/v1'
# Optional: set to responses for the Responses API; the default is chat_completions.
export MIDNIGHT_COMPATIBLE_WIRE_API='responses'
npm start
```

Additional optional variables are `MIDNIGHT_COMPATIBLE_NAME`, `ANTHROPIC_API_KEY` with `MIDNIGHT_ANTHROPIC_MODEL`, and `GOOGLE_API_KEY` with `MIDNIGHT_GOOGLE_MODEL`. The compatible endpoint must use HTTPS unless it points to loopback. Only configured providers are listed; this prototype does not claim to include every model on the market.

To use a different provider, add a server-side adapter in `src/server-providers.js`. Keep secrets on the server and pass only the provider/model selection and the minimum game context needed for the current turn.

Set `PORT` to choose another local port (default `4173`). The development server binds to `127.0.0.1`.

## Game guide

The app includes a Chinese/English tutorial. The full Chinese rules are in [`outputs/游戏指南.md`](outputs/游戏指南.md). The main loop combines role-specific night actions with two public daytime chat rounds, anonymous voting, an optional farewell after daytime elimination, and a shared win for the final two. Persona cards are public; secret faction roles remain private according to game rules. Scores are feedback, not a substitute for votes.

This repository is a local prototype. Multiple human seats can play in one browser window; online rooms with separate players require multiplayer infrastructure and authentication.

## Development and verification

```sh
npm test
node --check server.js
node --check src/app.js
node --check src/game-engine.js
node --check src/server-providers.js
```

The test suite uses Node.js's built-in test runner; no package installation is required.

## License

Original work in this repository is licensed under [MITNC-1.0 (MIT + NO CLAUDE)](LICENSE). Section 2 excludes Anthropic, PBC, its affiliates, and the other parties defined there.

---

# Midnight-ai（中文）

**以群聊为核心的中英双语狼人杀，让每位参与者都能发声。**

Midnight-ai 邀请真人玩家与可配置的 AI 席位进入同一场悬疑群聊。每位参与者自行填写并提交虚构人物卡：人物资料公开，阵营身份保密。玩家通过夜间行动、分轮讨论、匿名投票和退场感言推动剧情，直到最后两名存活者共同获胜。

## 功能

- 支持中文和英文界面。
- 每局 5–12 个席位，可以设置一个或多个真人席位；真人和 AI 都可以随机分配身份，也可以指定真人身份或指定某个 AI 席位的身份。
- 每位参与者填写自己的公开人物卡，包括姓名、年龄、星座、MBTI、职业、经历、动机、说话风格和价值观，全员都可以查看。
- 白天进行两轮群聊接龙；夜间由对应身份采取行动；白天投票出局的玩家可以发表公开退场感言。
- 隐藏身份根据规则保密；狼人可以看到同伴阵营。参与度和“证明”主题的公开表现会单独计分，不影响淘汰结果。
- 默认使用按人物卡生成的离线模拟玩家，也可以接入配置好的兼容模型服务。模型超时或返回异常时会自动降级为本地模拟发言。
- 游戏内提供双语新手教程和详细规则文档。

“证明自己是真人”是虚构的游戏讨论主题，不会核验现实身份，也不会判定参与者究竟是真人还是 AI。

## 运行要求

- Node.js 20 或更高版本
- npm（随 Node.js 安装）

## 本地启动

```sh
npm start
```

访问 [http://127.0.0.1:4173](http://127.0.0.1:4173)。开发时可以运行 `npm run dev`，以便修改代码后自动重启。离线模拟模式不需要模型 API 密钥。

## 接入 AI 模型

在服务端通过环境变量配置模型凭据。请勿将密钥放入浏览器代码或提交到仓库。游戏只会列出已配置的 Provider 和模型。

OpenAI 兼容服务支持 Chat Completions 或 Responses API。POSIX Shell 配置示例（启动前请在本机替换为自己的服务地址、模型名称和密钥）：

```sh
export MIDNIGHT_COMPATIBLE_API_KEY='你的密钥'
export MIDNIGHT_COMPATIBLE_MODEL='你的模型 ID'
export MIDNIGHT_COMPATIBLE_BASE_URL='https://你的服务地址/v1'
# 可选：设为 responses 以使用 Responses API；默认值是 chat_completions。
export MIDNIGHT_COMPATIBLE_WIRE_API='responses'
npm start
```

还可设置可选变量 `MIDNIGHT_COMPATIBLE_NAME`、`ANTHROPIC_API_KEY` 与 `MIDNIGHT_ANTHROPIC_MODEL`、`GOOGLE_API_KEY` 与 `MIDNIGHT_GOOGLE_MODEL`。兼容接口必须使用 HTTPS，环回本地地址除外。目前项目只列出已配置的服务，不声称涵盖市面上的所有模型。

如需接入其他模型服务，可以在服务端 `src/server-providers.js` 中添加适配器。请将密钥保留在服务端，并且只发送当前回合必需的最少游戏上下文。

`PORT` 环境变量可以修改本地端口，默认为 `4173`。开发服务器只绑定到 `127.0.0.1`。

## 游戏说明

应用内含中英双语新手教程，完整中文规则见 [`outputs/游戏指南.md`](outputs/游戏指南.md)。主要流程包括身份专属夜间行动、白天两轮公开群聊、匿名投票、白天出局后的可选退场感言，以及最后两人共同获胜。公开人物卡对全体可见，隐藏阵营按游戏规则保密。评分仅用于反馈，不会取代投票决定出局玩家。

此仓库当前是本地原型。多个真人席位可以在同一浏览器窗口中游玩；分布式真人联机房间还需要联机基础设施和身份认证。

## 开发与验证

```sh
npm test
node --check server.js
node --check src/app.js
node --check src/game-engine.js
node --check src/server-providers.js
```

项目使用 Node.js 内置测试运行器，无须安装额外依赖。

## 许可证

本项目的原创内容采用 [MITNC-1.0（MIT + NO CLAUDE）](LICENSE) 许可。第 2 条明确排除 Anthropic, PBC、其关联方及该条列明的其他主体。
