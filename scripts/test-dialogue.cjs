const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createBot } = require("../bot.cjs");

const KILO = "https://ai-gateway.kilo.ai/api/v1/chat/completions";
const update = (chat, sender, text, type = "group") => ({
  message: { chat: { id: chat, type }, from: { id: sender }, message_id: 7, text },
});

test("free model, group continuity, legacy fallback cleanup and failure isolation", async () => {
  const oldFetch = global.fetch;
  const calls = [], replies = [];
  const mem = new Map([["-10:2", [
    { role: "user", content: "黄" }, { role: "assistant", content: "我在，接着说。" },
  ]]]);
  const bot = createBot({ BOT_TOKEN: "test" }, { mem });
  let failure = false, telegramReject = false;
  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    if (url.endsWith("/sendMessage")) {
      replies.push(body);
      return Response.json({ ok: !telegramReject });
    }
    if (url.endsWith("/sendChatAction")) return Response.json({ ok: true });
    assert.equal(url, KILO);
    assert.match(body.model, /:free$/);
    assert.equal(new Headers(options.headers).has("Authorization"), false);
    calls.push(body.messages);
    if (failure) return Response.json({error: {message: "unavailable"}}, {status: 503});
    return Response.json({choices:[{message:{content:"真正的回复",reasoning:"不显示的思考"}}]});
  };
  try {
    await bot.handle(update(-10, 2, "我喜欢蓝色"));
    await bot.handle(update(-10, 2, "刚才那个颜色再说一遍"));
    assert.equal(calls.length, 2);
    assert(calls[1].some(m => m.content === "我喜欢蓝色"));
    assert(!calls[1].some(m => m.content === "黄" || m.content.includes("接着说")));
    assert.equal(replies[1].text, "真正的回复");
    assert.equal(replies[1].reply_to_message_id, 7);
    await bot.handle(update(-10, 3, "新的群成员"));
    await bot.handle(update(10, 2, "私聊测试", "private"));
    assert(!calls[2].some(m => m.content.includes("我喜欢蓝色")));
    assert(!calls[3].some(m => m.content.includes("我喜欢蓝色")));
    const before = JSON.stringify([...mem]);
    failure = true;
    await bot.handle(update(-10, 2, "临时失败"));
    assert.match(replies.at(-1).text, /没能回复/);
    assert.equal(JSON.stringify([...mem]), before);
    failure = false;
    telegramReject = true;
    await assert.rejects(bot.handle(update(-10, 2, "未发出")), /telegram_send_failed/);
    assert.equal(JSON.stringify([...mem]), before);
  } finally { global.fetch = oldFetch; }
});

test("the website button opens the official site without changing merchant registration", async () => {
  const oldFetch = global.fetch;
  const bot = createBot({ BOT_TOKEN: "test" });
  let text;
  global.fetch = async (url, options) => {
    assert.match(url, /\/sendMessage$/);
    text = JSON.parse(options.body).text;
    return Response.json({ok: true});
  };
  try {
    await bot.handle(update(10, 2, "附近吃什么", "private"));
    assert.match(text, /<a href="https:\/\/youxuanfood\.com\/">官网首页<\/a>/);
    assert.match(text, /<a href="https:\/\/youxuanfood\.com\/merchant\.html">商户注册<\/a>/);
  } finally { global.fetch = oldFetch; }
});
