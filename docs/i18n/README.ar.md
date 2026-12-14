# Above All — Starter Kit (العربية)

[English](../../README.md) · [Português](./README.pt.md) · [中文](./README.zh-CN.md) · [हिन्दी](./README.hi.md)

ملخص عربي مختصر لحزمة Starter Kit. الدليل الكامل الأساسي متاح بالإنجليزية في [README](../../README.md).

- **Omni Model Router** — يوجّه المهام البسيطة وبيانات PII إلى Ollama المحلي، والمهام المعقدة إلى DeepSeek/مزوّدات أخرى مهيأة.
- **Cyber Sentinel** — يحجب حقن المطالبات وحقن SQL، يطبّق تحديد المعدل، ويرسل تنبيهات HITL عند تفعيل Safe Mode.
- **Fail-closed افتراضياً** — لا تُرسل بيانات PII إلى السحابة؛ إذا كان Ollama المحلي غير متاح يُحجب الطلب.
- **لا أسرار في المستودع** — مفاتيح API فقط عبر متغيرات البيئة أو `.env` المحلي غير المُدرج في Git.

وثائق مفيدة: [إقامة البيانات](../DATA_RESIDENCY.md) · [التقنين Unicode وJCS](../CANONICALIZATION.md) · [قوالب HITL والتنبيهات](./HITL_TEMPLATES.md).

**الترخيص:** الكود بموجب Apache-2.0. **Brand:** Above All emblem — brand asset of Abel Mugano (الشعار غير مشمول بترخيص Apache-2.0).
