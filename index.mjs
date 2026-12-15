import dotenv from 'dotenv';
import express from 'express';
import mysql from 'mysql2/promise';
import bcrypt from 'bcrypt';
import session from 'express-session';

import {
    normalizeUsername,
    validateUsername,
    validatePassword,
    parsePositiveInteger,
    validateAnimalName,
    validateImageUrl,
} from './lib/validation.mjs';

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

app.set('view engine', 'ejs');
app.use(express.static('public'));

app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(express.json({ limit: '20kb' }));

dotenv.config({ path: new URL('./.env', import.meta.url) });
// All secrets and database settings are supplied through the environment.
const requiredEnvironment = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'SESSION_SECRET', 'ANIMALS_API_KEY'];
const missingEnvironment = requiredEnvironment.filter((key) => !process.env[key]);
if (missingEnvironment.length) {
    throw new Error(`Missing required environment variables: ${missingEnvironment.join(', ')}`);
}

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: Number(process.env.DB_PORT) || 3306,
    waitForConnections: true,
    connectionLimit: 10,
});

app.set('trust proxy', 1); // Required when deployed behind a trusted HTTPS proxy.
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProduction,
        maxAge: 1000 * 60 * 60 * 4,
    },
}))

function getCharacteristics(animal) {
    return animal?.facts?.[0]?.characteristics || {};
}

async function apiCall(animalName) {
    const apiKey = process.env.ANIMALS_API_KEY;

    try {
        const url = `https://api.api-ninjas.com/v1/animals?name=${encodeURIComponent(animalName)}`;
        const response = await fetch(url, { headers: { 'X-Api-Key': apiKey } });
        if (!response.ok) return [];
        const factData = await response.json();
        return Array.isArray(factData) ? factData : [];
    } catch (error) {
        console.error('Animal facts API request failed:', error.message);
        return [];
    }
}

async function animalsAndFacts(region) {
    const [rows] = await pool.query(
        'SELECT * FROM Animals NATURAL JOIN Regions WHERE region = ?',
        [region]
    );
    for (const animal of rows) {
        animal.facts = await apiCall(animal.name);
    }
    return rows;
}

function getDiets(animalList) {
    const diets = new Set();
    for (const animal of animalList) {
        const diet = getCharacteristics(animal).diet;
        if (diet) diets.add(diet);
    }
    return { diets: [...diets].sort() };
}

function getHabitats(animalList) {
    const habitats = new Set();
    for (const animal of animalList) {
        const habitat = getCharacteristics(animal).habitat;
        if (habitat) habitats.add(habitat);
    }
    return { habitats: [...habitats].sort() };
}

async function getRegions() {
    const [rows] = await pool.query('SELECT regionID, region FROM Regions ORDER BY region');
    return rows;
}

async function getRegionName(regionKey) {
    const regionId = parsePositiveInteger(String(regionKey ?? ''));
    if (!regionId) return '';
    const [rows] = await pool.query('SELECT * FROM Regions WHERE regionID = ?', [regionId]);
    return rows.length ? rows[0].region : '';
}

async function setAnimals(region) {
    // animalsAndFacts already fetches API facts; do not make the same calls twice.
    return animalsAndFacts(region);
}

function renderLoginError(res, error) {
    return res.status(400).render('login.ejs', { error, success: '' });
}

function renderSignupError(res, error, username = '') {
    return res.status(400).render('newUser.ejs', { error, username });
}

//routes
// Public landing and account pages.
app.get('/', (req, res) => {
    res.render('home.ejs', { redirect: false, logout: false });
});

app.get('/login', (req, res) => {
    res.render('login.ejs', { error: '', success: req.query.created ? 'Account created. Please log in.' : '' });
});

app.post('/login', async (req, res) => {
    const usernameResult = validateUsername(req.body.username);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!usernameResult.valid || !password) {
        return renderLoginError(res, 'Enter a valid username and password.');
    }

    const [rows] = await pool.query('SELECT * FROM Accounts WHERE username = ?', [usernameResult.value]);
    if (!rows.length || !(await bcrypt.compare(password, rows[0].password))) {
        return renderLoginError(res, 'Username or password is incorrect.');
    }

    await new Promise((resolve, reject) => {
        req.session.regenerate(error => error ? reject(error) : resolve());
    });
    req.session.authenticated = true;
    req.session.role = 'user';
    req.session.username = usernameResult.value;
    return res.redirect('/regionMap');
});

app.get('/newUser', (req, res) => {
    res.render('newUser.ejs', { error: '', username: '' });
});

app.post('/createUser', async (req, res) => {
    const usernameResult = validateUsername(req.body.username);
    const passwordResult = validatePassword(req.body.password);
    const username = normalizeUsername(req.body.username);

    if (!usernameResult.valid) return renderSignupError(res, usernameResult.message, username);
    if (!passwordResult.valid) return renderSignupError(res, passwordResult.message, username);

    try {
        const [existing] = await pool.query('SELECT 1 FROM Accounts WHERE username = ? LIMIT 1', [usernameResult.value]);
        if (existing.length) {
            return renderSignupError(res, 'That username is already taken. Please choose another.', usernameResult.value);
        }

        const hashedPassword = await bcrypt.hash(passwordResult.value, 12);
        await pool.query(
            'INSERT INTO Accounts (username, password) VALUES (?, ?)',
            [usernameResult.value, hashedPassword]
        );
        return res.redirect('/login?created=1');
    } catch (error) {
        // The database should also enforce UNIQUE(username) to prevent race-condition duplicates.
        if (error.code === 'ER_DUP_ENTRY') {
            return renderSignupError(res, 'That username is already taken. Please choose another.', usernameResult.value);
        }
        throw error;
    }
});

// All animal browsing and mutation routes require a signed-in user.
app.get('/regionMap', isUserAuthenticated, async (req, res) => {
    res.render('regionMap.ejs');
});

app.get('/animalList', isUserAuthenticated, async (req, res) => {
    const region = await getRegionName(req.query.regionKey);
    if (!region) return res.status(404).render('error.ejs', { message: 'That region could not be found.' });

    const animals = await setAnimals(region);
    res.render('animalList.ejs', { animals, region, diets: getDiets(animals), habitats: getHabitats(animals) });
});

app.post('/filter', isUserAuthenticated, async (req, res) => {
    const region = typeof req.body.region === 'string' ? req.body.region : '';
    const diet = typeof req.body.diets === 'string' ? req.body.diets : '';
    const selectedHabitats = [].concat(req.body.habitats || []).filter(value => typeof value === 'string');
    const allAnimals = await setAnimals(region);
    const filteredAnimals = allAnimals.filter(animal => {
        const characteristics = getCharacteristics(animal);
        const matchesDiet = !diet || characteristics.diet === diet;
        const matchesHabitat = !selectedHabitats.length || selectedHabitats.includes(characteristics.habitat);
        return matchesDiet && matchesHabitat;
    });

    res.render('animalList.ejs', {
        animals: filteredAnimals,
        region,
        diets: getDiets(allAnimals),
        habitats: getHabitats(allAnimals),
    });
});

app.post('/refreshList', isUserAuthenticated, async (req, res) => {
    const region = typeof req.body.region === 'string' ? req.body.region : '';
    const animals = await setAnimals(region);
    res.render('animalList.ejs', { animals, region, diets: getDiets(animals), habitats: getHabitats(animals) });
});

// Add an animal (the second INSERT action required by the project rubric).
app.get('/addAnimal', isUserAuthenticated, async (req, res) => {
    const regions = await getRegions();
    const selectedRegion = parsePositiveInteger(String(req.query.regionKey ?? ''));
    res.render('addAnimal.ejs', { regions, selectedRegion, error: '' });
});

app.post('/addAnimal', isUserAuthenticated, async (req, res) => {
    const nameResult = validateAnimalName(req.body.name);
    const imageResult = validateImageUrl(req.body.img);
    const regionId = parsePositiveInteger(String(req.body.regionID ?? ''));
    const regions = await getRegions();

    if (!nameResult.valid || !imageResult.valid || !regionId) {
        const error = !nameResult.valid ? nameResult.message
            : !imageResult.valid ? imageResult.message
                : 'Please choose a valid region.';
        return res.status(400).render('addAnimal.ejs', { regions, selectedRegion: regionId, error });
    }

    const [regionRows] = await pool.query('SELECT regionID FROM Regions WHERE regionID = ?', [regionId]);
    if (!regionRows.length) {
        return res.status(400).render('addAnimal.ejs', { regions, selectedRegion: '', error: 'That region does not exist.' });
    }

    // Column names match the fields already read by the existing animal list.
    await pool.query(
        'INSERT INTO Animals (name, regionID, img, likes) VALUES (?, ?, ?, 0)',
        [nameResult.value, regionId, imageResult.value]
    );
    return res.redirect(`/animalList?regionKey=${regionId}`);
});

// Edit the name and image URL of an existing animal (SQL UPDATE).
app.get('/editAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(String(req.query.animalKey ?? ''));
    if (!animalKey) return res.status(400).render('error.ejs', { message: 'Invalid animal.' });

    const [rows] = await pool.query('SELECT * FROM Animals WHERE animalKey = ?', [animalKey]);
    if (!rows.length) return res.status(404).render('error.ejs', { message: 'Animal not found.' });
    return res.render('editAnimal.ejs', { animal: rows[0], error: '' });
});

app.post('/editAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(String(req.body.animalKey ?? ''));
    const nameResult = validateAnimalName(req.body.name);
    const imageResult = validateImageUrl(req.body.img);
    if (!animalKey) return res.status(400).render('error.ejs', { message: 'Invalid animal.' });

    const [rows] = await pool.query('SELECT * FROM Animals WHERE animalKey = ?', [animalKey]);
    if (!rows.length) return res.status(404).render('error.ejs', { message: 'Animal not found.' });
    if (!nameResult.valid || !imageResult.valid) {
        const error = !nameResult.valid ? nameResult.message : imageResult.message;
        return res.status(400).render('editAnimal.ejs', {
            animal: { ...rows[0], name: typeof req.body.name === 'string' ? req.body.name : rows[0].name, img: typeof req.body.img === 'string' ? req.body.img : rows[0].img },
            error,
        });
    }

    await pool.query(
        'UPDATE Animals SET name = ?, img = ? WHERE animalKey = ?',
        [nameResult.value, imageResult.value, animalKey]
    );
    return res.redirect(`/animalList?regionKey=${rows[0].regionID}`);
});

app.post('/likeAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(String(req.body.animalKey ?? ''));
    if (!animalKey) return res.status(400).json({ successful: false, message: 'Invalid animal.' });

    const [result] = await pool.query(
        'UPDATE Animals SET likes = COALESCE(likes, 0) + 1 WHERE animalKey = ?',
        [animalKey]
    );
    if (!result.affectedRows) return res.status(404).json({ successful: false, message: 'Animal not found.' });
    return res.json({ successful: true });
});

app.post('/unlikeAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(String(req.body.animalKey ?? ''));
    if (!animalKey) return res.status(400).json({ successful: false, message: 'Invalid animal.' });

    const [result] = await pool.query(
        'UPDATE Animals SET likes = GREATEST(COALESCE(likes, 0) - 1, 0) WHERE animalKey = ?',
        [animalKey]
    );
    if (!result.affectedRows) return res.status(404).json({ successful: false, message: 'Animal not found.' });
    return res.json({ successful: true });
});

//function to check that the user is authenticated
function isUserAuthenticated(req, res, next) {
    if (req.session.authenticated) {
        next();
    } else {
        res.render('home.ejs', { redirect: true, logout: false });
    }
}

app.get('/logout', isUserAuthenticated, (req, res, next) => {
    req.session.destroy(error => {
        if (error) return next(error);
        res.clearCookie('connect.sid');
        return res.redirect('/');
    });
});

// A small diagnostic endpoint that does not expose database contents.
app.get('/dbTest', isUserAuthenticated, async (req, res) => {
    await pool.query('SELECT 1');
    res.send('Database connection successful.');
});

app.use((req, res) => {
    res.status(404).render('error.ejs', { message: 'The page you requested could not be found.' });
});

app.use((error, req, res, next) => {
    console.error('Application request failed:', error.message);
    if (res.headersSent) return next(error);
    return res.status(500).render('error.ejs', { message: 'Something went wrong. Please try again later.' });
});

if (process.env.NODE_ENV !== 'test') {
    const port = Number(process.env.PORT) || 3000;
    app.listen(port, () => console.log(`Express server listening on port ${port}`));
}

export { app, pool, getDiets, getHabitats, getRegionName, setAnimals };