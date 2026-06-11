import { OpenAI } from "openai/client.js";
import "dotenv/config";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

if (!OPENAI_API_KEY) {
    console.error(
        "ai.js: не найден OPENAI_API_KEY в .env\n" +
        "Получи ключ на https://platform.openai.com/api-keys\n" +
        "Не забудь выставить лимит $1 в Dashboard → Settings → Limits!",
    );
    process.exit(1);
}

const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

export async function transcribeAudio(buffer, filename = "voice.oga"){
    const file = new File([new Uint8Array(buffer)], filename, { type: "audio/ogg" });
    const transcription = await openai.audio.transcriptions.create({
        model: "whisper-1",
        file,
    });
    return transcription.text.trim();
}

export async function extractVocab(text) {
    const response = await openai.chat.completions.create({
        model: "gpt-5.4-mini",
        temperature: 0,
        messages: [
            {
                role: "system",
                content: 
                    "You are a multilingual vocabulary extractor for English learners. " +
                    "Given a sentence in ANY language, extract up to 8 unique meaningful " +
                    "content words (nouns, verbs, adjectives). Ignore stop-words. " +
                    'Reply ONLY as a JSON array: [{"en":"apple","ru":"яблоко"}, ...]. ' +
                    "No explanation, no markdown, just the array.",
            },
            { role: "user", content: text },
        ],
    });

    const raw = response.choices[0]?.message?.content ?? "[]";
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (item) => item &&
                typeof item.en === "string" && item.en.trim() &&
                typeof item.ru === "string" && item.ru.trim(),
        );
    } catch {
        const match = raw.match(/\[[\s\S]*\]/);
        if (match) { try { return JSON.parse(match[0]); } catch { return []; } }
        return [];
    }
}

export async function describeImage(imageUrl) {
    const response = await openai.chat.completions.create({
        model: "gpt-5.4-mini",
        temperature: 0,
        max_completion_tokens: 300,
        messages: [{
            role: "user",
            content: [
                {
                    type: "text",
                    text:
                    "List up to 6 distinct visible objects in this image. " +
                    'Reply ONLY as a JSON array: [{"en":"apple","ru":"яблоко"}, ...]. ' +
                    "Use simple, common nouns. No explanations, no markdown — just the array.",
                },
                {
                    type: "image_url",
                    image_url: { url: imageUrl, detail: "low" },
                },
            ],
        }],
    })

    const raw = response.choices[0]?.message?.content ?? "[]";

    try {
        const parsed = JSON.parse(raw);

        if (!Array.isArray(parsed)) return [];

        return parsed
            .filter((item) => item &&
                typeof item.en === "string" && item.en.trim() &&
                typeof item.ru === "string" && item.ru.trim())
            .slice(0, 6);
    } catch {
        const match = raw.match(/\[[\s\S]*\]/);
        if (match) { try { return JSON.parse(match[0]).slice(0, 6); } catch { return []; } }
        return [];
    }
}

export async function askQuestion(words) {
    if (!words.length) {
        throw new Error("No words provided");
    }

    const wordsList = words.map(w => w.en).join(", ");
    const response = await openai.chat.completions.create({
        model: "gpt-5.4-mini",
        temperature: 0,
        messages: [{
            role: "user",
            content: 
                `You are an English tutor.
                Create ONE short conversational question.
                The student must naturally use these words in the answer:
                ${wordsList}

                Requirements:
                - question only
                - max 20 words
                - friendly tone
                `
        }]
    });
    
    return response.choices[0]?.message?.content?.trim();
}

export async function checkAnswer(answer, targetWords){
    if (!answer.length) {
        throw new Error("No answer provided");
    }
    if (!targetWords.length) {
        throw new Error("No words provided");
    }

    const wordsList = targetWords.join(", ");
    const response = await openai.chat.completions.create({
        model: "gpt-5.4-mini",
        temperature: 0,
        messages: [{
            role: "system",
            content: `
                You are an English teacher.

                Return only JSON.
                No markdown.
                No explanations.
                `
            },
            {
            role: "user",
            content: 
                `Target words: 
                ${wordsList}
                
                Student answer:
                ${answer}
                
                Return ONLY valid JSON:
                
                {
                    "usedWords": [],
                    "feedback": ""
                }`
        }]
    });

    const raw = response.choices[0]?.message?.content ?? "{}";
    try {
        return JSON.parse(raw);
    } catch (err) {
        console.error("Failed to parse GPT JSON:", raw);

        return {
            usedWords: [],
            feedback: "I couldn't evaluate your answer."
        };
    }
}

export async function suggestWord(knownWords) {
    if (!knownWords.length) {
        throw new Error("No words");
    }

    const wordsList = knownWords.join(", ");
    const response = await openai.chat.completions.create({
        model: "gpt-5.4-mini",
        temperature: 0,
        response_format: {
            type: "json_object"
        },
        messages: [
            {
                role: "system",
                content: `
                    You are an English vocabulary tutor.

                    Return only valid JSON.
                    No markdown.
                    No explanations.
                `
            },
            {
            role: "user",
            content: 
                `
                    You are an English vocabulary tutor.
                    The student already knows:
                    ${wordsList}
                    
                    Suggest ONE useful intermediate English word
                    that is NOT in the list above.

                    Requirements:
                    - translation MUST be in Russian
                    - use a single common Russian translation
                    - example MUST be in English
                    - check_question MUST be in English

                    Return ONLY valid JSONs:
                    {
                        "word": "",
                        "translation": "",
                        "example": "",
                        "check_question": ""
                    }
                `
        }]
    })

    const raw = response.choices[0]?.message?.content ?? "{}";
    try {
        return JSON.parse(raw);
    } catch (err) {
        console.error("Failed to parse GPT JSON:", raw);

        return {
            word: "",
            translation: "",
            example: "",
            check_question: ""
        };
    }
}

export async function checkNewWordAnswer(pendingWord, answer) {
    if (!answer.length) {
        throw new Error("No answer provided");
    }
    if (!pendingWord) {
        throw new Error("No words provided");
    }

    const response = await openai.chat.completions.create({
        model: "gpt-5.4-mini",
        temperature: 0,
        messages: [{
            role: "system",
            content: `
                You are an English teacher.

                No markdown.
                No explanations.
                `
            },
            {
            role: "user",
            content: 
                `Word: 
                ${pendingWord.word}

                Meaning:
                ${pendingWord.translation}

                Question:
                ${pendingWord.check_question}
                
                Student answer:
                ${answer}
                
                Return ONLY:

                YES

                or

                NO`
        }]
    });

    const result = response.choices[0]?.message?.content?.trim();

    return result;
}