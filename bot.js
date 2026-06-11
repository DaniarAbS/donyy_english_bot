import { Bot, InlineKeyboard, session } from "grammy";
import { readFileSync } from "node:fs";
import { dbSelect, dbUpsert, dbInsert, updatePracticedWords } from "./src/db.js";
import { getWeather } from "./src/weather.js";
import { transcribeAudio, extractVocab, askQuestion, checkAnswer, suggestWord, checkNewWordAnswer } from "./src/ai.js";
import { describeImage } from "./src/ai.js";

const env = readFileSync(".env", "utf8");

const token = env.split("\n").find((l) => l.startsWith("TELEGRAM_BOT_TOKEN="))?.split("=")[1]?.trim();

const bot = new Bot(token);

bot.use(
    session({
        initial: () => ({
            state: "idle",
            targetWords: [],
            pendingWord: null,
        })
    })
);

bot.command("start", (ctx) => {
    const name = ctx.from?.first_name || "friend";

    ctx.reply(`Hello, ${name}! 🖐`)
});
bot.command("help", ctx => ctx.reply(
    "/start - say hi\n" +
    "/word - random English word with translation \n" +
    "/quiz - test your vocabulary \n" + 
    "/score - see your points \n" + 
    "/leaderboard - see the leaders \n" + 
    "/add - add new words \n" +
    "/new_word - add new word by AI \n" +
    "/speaking - practice words with AI \n" +
    "/help - this list",
))
bot.command("word", async (ctx) => {
    const words = await dbSelect("dictionary_words", "select=en,ru");

    if (!words.length) return ctx.reply("Словарь пуст! Добавь слово: /add sun солнце");

    const w = words[Math.floor(Math.random() * words.length)];

    ctx.reply(`📖 *${w.en}* — ${w.ru}`, {
        parse_mode: "Markdown",
    });
})
bot.command("quiz", async (ctx) => {
    const words = await dbSelect("dictionary_words", "select=en,ru");

    const correct = words[Math.floor(Math.random() * words.length)];

    const wrong = words
        .filter((w) => w !== correct)
        .sort(() => Math.random() - 0.5)
        .slice(0, 2);

    const options = [correct, ...wrong].sort(() => Math.random() - 0.5);

    const kb = new InlineKeyboard();

    for (const opt of options) {
        const tag = opt === correct ? "ok" : "no";

        kb.text(
            opt.ru,
            `quiz:${tag}:${correct.en}:${correct.ru}`
        ).row();
    }

    ctx.reply(`How do you say *${correct.en}* in Russian?`, {
        parse_mode: "Markdown",
        reply_markup: kb,
    });
})

bot.on("callback_query", async (ctx) => {
    const data = ctx.callbackQuery.data;

    const [type, result, en, ru] = data.split(":");

    if (type !== "quiz") return;

    await ctx.answerCallbackQuery();

    if (result === "ok") {

        const userId = ctx.from.id;

        const rows = await dbSelect(
            "scores",
            `user_id=eq.${userId}&select=points`
        );

        const current = rows[0]?.points ?? 0;

        await dbUpsert(
            "scores",
            {
                user_id: userId,
                user_name: ctx.from.first_name || "Player",
                points: current + 1,
            },
            "user_id"
        );

        await ctx.reply(
            `🎉 Right! *${en}* = ${ru}`,
            { parse_mode: "Markdown" }
        );

    } else {

        await ctx.reply(
            `💀 Not quite. *${en}* = ${ru}`,
            { parse_mode: "Markdown" }
        );
    }
})

bot.command("score", async (ctx) => {
    const userId = ctx.from.id;
    const rows = await dbSelect("scores", `user_id=eq.${userId}&select=user_name,points`);

    if (!rows.length) return ctx.reply("У тебя 0 очков. Сыграй в /quiz!");

    ctx.reply(`🏆 ${rows[0].user_name}: ${rows[0].points} очков`);
});

bot.command("leaderboard", async (ctx) => {
  const top = await dbSelect("scores", "order=points.desc&limit=5&select=user_name,points");

  if (!top.length) return ctx.reply("Таблица рекордов пуста — стань первым! /quiz 🏁");

  const medals = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣"];
  const text = top.map((r, i) => `${medals[i]} ${r.user_name}: ${r.points}`).join("\n");

  ctx.reply(`*Таблица рекордов:*\n\n${text}`, { parse_mode: "Markdown" });
});

bot.command("add", async (ctx) => {
  const text = ctx.match;
  const firstSpace = text.indexOf(" ");

  if (firstSpace === -1) return ctx.reply("Формат: /add английское русское\nПример: /add sun солнце");

  const en = text.slice(0, firstSpace).toLowerCase();
  const ru = text.slice(firstSpace + 1).trim();

  if (!/^[a-z]+$/.test(en)) return ctx.reply("Первое слово должно быть на английском.");

  try {
    // FK guard: пользователь обязан быть в scores до вставки слова
    await dbUpsert(
      "scores",
      { user_id: ctx.from.id, user_name: ctx.from.first_name || "Player" },
      "user_id",
    );

    await dbInsert("dictionary_words", {
      en, ru, added_by: ctx.from.id, source: "manual",
    });
    ctx.reply(`✅ Добавил: *${en}* — ${ru}\nТеперь слово участвует в /quiz!`, {
      parse_mode: "Markdown",
    });
  } catch (err) {
    // Парсим PostgreSQL-код из JSON-тела ответа Supabase
    let pgCode = "";
    try { pgCode = JSON.parse(err.body || "{}").code; } catch {}

    // 23505 = unique constraint — слово уже есть
    if (pgCode === "23505" || err.status === 409) {
      ctx.reply(`⚠️ Слово *${en}* уже есть в словаре.`, { parse_mode: "Markdown" });
    } else {
      console.error("Ошибка /add:", err.message);
      ctx.reply("Что-то пошло не так. Попробуй ещё раз.");
    }
  }
});

// bot.command("weather", async (ctx) => {
//     const city = (ctx.match || "").trim();
//     if (!city) return ctx.reply("Укажи город: /weather Almaty");
//     try {
//         const result = await getWeather(city);
//         ctx.reply(result, { parse_mode: "Markdown" });
//     } catch (err) {
//         await ctx.reply(`❌ ${err.message}`);
//     }
// });

async function downloadTelegramFile(fileId) {
    const file = await bot.api.getFile(fileId);
    const url =  `https://api.telegram.org/file/bot${token}/${file.file_path}`;

    return Buffer.from(await (await fetch(url)).arrayBuffer());
}

bot.on("message:voice", async (ctx) => {
    await ctx.reply("🎙 Слышу! Распознаю речь...");
    
    try {
        const buffer = await downloadTelegramFile(ctx.message.voice.file_id);
        console.log(`📥 Скачал аудио: ${buffer.length} байт`);

        const text = await transcribeAudio(buffer, "voice.oga");
        await ctx.reply(`📝 Распознал: "${text}"\nПеревожу слова...`);

        const words = await extractVocab(text);
        
        if (!words.length) {
            return ctx.reply("Не смог извлечь слова. Попробуй сказать предложение с существительными");
        }

        let added = 0;

        for (const {en, ru} of words) {
            try {
                await dbInsert("dictionary_words", {
                    en: en.toLowerCase(), ru, added_by: ctx.from.id, source: "voice",
                });
                added++;
            } catch {

            }
        }
        const list = words.map((w) => `• *${w.en}* — ${w.ru}`).join("\n");
        ctx.reply(`✅ Добавил ${added} слов:\n\n${list}\n\nТеперь в /quiz! 🎯`, {
            parse_mode: "Markdown",
        })
    } catch (err) {
        ctx.reply(`❌ Ошибка: ${err.message}`);
    }
});

bot.on("message:photo", async (ctx) => {
    await ctx.reply("🖼 Вижу фото! Анализирую...");

    try {
        const largest = ctx.message.photo[ctx.message.photo.length-1];
        const file = await bot.api.getFile(largest.file_id);
        const imageUrl = `https://api.telegram.org/file/bot${token}/${file.file_path}`;

        console.log(`🖼 Фото: ${file.file_path}`);

        const words = await describeImage(imageUrl);
        if (!words.length) return ctx.reply("Не смог распознать обьекты.");

        let added = 0;
        for (const { en, ru } of words) {
            try {
                await dbInsert("dictionary_words", {
                    en: en.toLowerCase(), ru, added_by: ctx.from.id, source: "photo",
                });
                added++;
            } catch {   }
        }
        const allList = words.map((w) => `• *${w.en}* — ${w.ru}`).join("\n");
        ctx.reply(
            `👁 Нашел на фото:\n\n${allList}\n\n✅ Добавил ${added} новых слов в /quiz!`,
            { parse_mode: "Markdown" },
        )
    } catch (err) {
        ctx.reply(`❌ Ошибка: ${err.message}`);
    }
})

bot.command("new_word", async (ctx) => {
    const words = await dbSelect(
        "dictionary_words",
        `select=en&added_by=eq.${ctx.from.id}&order=created_at.desc&limit=50`
    );

    if (!words.length) return ctx.reply("Словарь пуст! Добавь слово: /add sun солнце");
    
    const knownWords = words.map(w => w.en);
    const new_w = await suggestWord(knownWords);

    ctx.session.state = "new_word_check";
    ctx.session.pendingWord = new_w;

    await ctx.reply(`
📖 New word: ${new_w.word}

Translation:
${new_w.translation}

💡 Example:
${new_w.example}

❓ Check yourself:
${new_w.check_question}

Reply in English.
`)
});

bot.command("speaking", async (ctx) => {
    const words = await dbSelect("dictionary_words", "select=en,ru");
    
    if (!words.length) return ctx.reply("Словарь пуст! Добавь слово: /add sun солнце");
    
    const count = Math.min(5, words.length);
    const randomWords = [...words]
        .sort(() => Math.random() - 0.5)
        .slice(0, count);
    console.log(randomWords);

    const wordsText = randomWords
        .map(w => `• ${w.en}`)
        .join("\n");

    const question = await askQuestion(randomWords);
    ctx.reply(`Use these words:\n\n${wordsText}\n\nQuestion:\n${question}`);
    
    ctx.session.state = "speaking";
    ctx.session.targetWords = randomWords.map(w => w.en);
})

bot.on("message:text", async (ctx) => {
    if (ctx.message.text.startsWith("/")) {
        return;
    }

    if (ctx.session.state === "speaking") {
        const result = await checkAnswer(
            ctx.message.text,
            ctx.session.targetWords
        )

        await updatePracticedWords(
            result.usedWords
        );

        await ctx.reply(result.feedback);

        ctx.session.state = "idle";
        ctx.session.targetWords = [];
        return;
    }

    if (ctx.session.state === "new_word_check") {
        const result = await checkNewWordAnswer(
            ctx.session.pendingWord,
            ctx.message.text
        )
        const verdict = result.trim().toUpperCase();

        if (verdict === "YES"){
            await dbInsert(
                "dictionary_words", 
                {
                    en: ctx.session.pendingWord.word,
                    ru: ctx.session.pendingWord.translation,
                    added_by: ctx.from.id,
                    source: "ai_suggested"
                }
            );
            await ctx.reply(`Excellent! "${ctx.session.pendingWord.word}" was added to your dictionary.`)
        } else if (result === "NO") {
            await ctx.reply("Not quite. Let's try another word later.")
        }
        
        ctx.session.state = "idle";
        ctx.session.pendingWord  = null;
        return;
    }

    
})

bot.start();