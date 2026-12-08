import express from 'express';
import fs from 'fs';
import https from 'https';
import cors from 'cors';
import managerApis from './manager';
import { apis as skillsApis } from './skills';
import { MAX_RECIPE_IMAGE_BYTES } from './skills/recipes/draft';
import { getProvidersRestApis } from './devices';
import { HttpError } from './errors';
import swaggerUi from 'swagger-ui-express';
import { defaultApiPath, getSwaggerDoc } from './swagger';
import { registerNotificationApi } from './core/notifications';
import { registerVisionUpload } from './vision/api';
import { authGate } from './auth/middleware';

/**
 * The largest body the recipes routes accept: the photo's own cap in base64
 * (4/3 of the bytes), doubled for the recipe around it. Derived from
 * `MAX_RECIPE_IMAGE_BYTES` so the two can never drift apart.
 */
const RECIPE_BODY_LIMIT = `${Math.ceil(
    (MAX_RECIPE_IMAGE_BYTES * 2) / (1024 * 1024)
)}mb`;

export async function setupRestApi() {
    const app = express();

    app.use(
        cors({
            origin: '*',
            exposedHeaders: ['Mcp-Session-Id'],
            allowedHeaders: ['Content-Type', 'Authorization', 'mcp-session-id'],
        })
    );

    // Login / API-token gate for the whole HTTP surface. It is a no-op while
    // `auth.enabled` is off; the public allowlist (login, status, setup, OTA
    // firmware, Swagger) lives in auth/middleware.ts.
    app.use(authGate);

    // Vision uploads carry a photo: raw bytes (or a base64 JSON body) far above
    // the 100 kB default of `express.json()`, so that route brings its own
    // parsers and must be mounted before the global one, which would otherwise
    // reject the request first.
    registerVisionUpload(app);

    // A recipe photo is a base64 data URL inside the JSON body: a few hundred kB,
    // where the global parser's 100 kB default would answer 413 before any route
    // runs. Scoped to the recipes routes, and safe in front of the global parser:
    // a body already read makes the second parser a no-op (body-parser's
    // `onFinished.isFinished`), so nothing is ever parsed twice.
    app.use(`${defaultApiPath}recipes`, express.json({ limit: RECIPE_BODY_LIMIT }));

    app.use(express.json());

    const swaggerDoc = await getSwaggerDoc();
    app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDoc));

    // init endpoints
    const apis = { ...managerApis, ...skillsApis, ...(await getProvidersRestApis()) };
    Object.entries(apis).forEach(([path, fullapi]) => {
        const builtPath = `${defaultApiPath}${path}`;
        Object.entries(fullapi).forEach(([methodName, endpoint]) => {
            (app as any)[methodName](builtPath, async (req: any, res: any) => {
                try {
                    if (endpoint?.fullHandler) {
                        await endpoint.fullHandler(req, res);
                    } else if (endpoint?.handler || endpoint) {
                        const result = await (endpoint?.handler ?? endpoint)(
                            req
                        );
                        result ? res.send(result) : res.sendStatus(204);
                    }
                } catch (e) {
                    if (e instanceof HttpError) {
                        res.status(e.httpStatus).json({
                            message: e.message,
                            ...((e as any).errors
                                ? { errors: (e as any).errors }
                                : {}),
                        });
                        return;
                    }
                    res.sendStatus(500);
                }
            });
            console.log(`[API] ${methodName.toUpperCase()}`, builtPath);
        });
    });

    registerNotificationApi(app);

    app.post('/api/restart', () => {
        process.exit(0);
    });

    // Error handler
    app.use((err: any, req: any, res: any, next: any) => {
        console.error(err.stack);
        const status = err?.status ?? err?.statusCode ?? 500;
        // A client error (a payload over the configured limit, malformed JSON)
        // is the caller's to fix: answer its status and a readable message.
        // Anything else stays a generic 500 — the stack is in the log, not the
        // body, so internal details never leak.
        if (status >= 400 && status < 500) {
            res.status(status).json({
                message: err?.message ?? 'Invalid request',
            });
            return;
        }
        res.status(500).json({ message: 'Something went wrong!' });
    });

    // await buildMcpServer(app);

    // Start the Express server
    const port = 9300;
    return app.listen(port, '0.0.0.0', () => {
        console.log(`Http server listening on port ${port}`);
        console.log(
            `Swagger available here: http://localhost:${port}/api-docs`
        );
    });
}
