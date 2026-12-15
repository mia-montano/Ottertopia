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

// Database connection.
const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    connectionLimit: 10
});

// Session configuration.
app.set('trust proxy', 1);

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
}));

// Gets animal characteristics returned by the API.
function getCharacteristics(animal) {
    return animal?.facts?.[0]?.characteristics || {};
}

// Gets animal information from the Animal Ninjas API.
async function apiCall(animalName) {
    const apiKey = process.env.ANIMALS_API_KEY;

    if (!apiKey) {
        console.error('Animal facts API key is missing.');
        return [];
    }

    try {
        const url = `https://api.api-ninjas.com/v1/animals?name=${encodeURIComponent(animalName)}`;

        const response = await fetch(url, {
            headers: { 'X-Api-Key': apiKey }
        });

        if (!response.ok) return [];

        const factData = await response.json();

        return Array.isArray(factData) ? factData : [];

    } catch (error) {
        console.error('Animal facts API request failed:', error.message);
        return [];
    }
}

// Gets animals and their API facts for a region.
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

// Gets the available animal diets.
function getDiets(animalList) {
    const diets = new Set();

    for (const animal of animalList) {
        const diet = getCharacteristics(animal).diet;

        if (diet) diets.add(diet);
    }

    return { diets: [...diets].sort() };
}

// Gets the available animal habitats.
function getHabitats(animalList) {
    const habitats = new Set();

    for (const animal of animalList) {
        const habitat = getCharacteristics(animal).habitat;

        if (habitat) habitats.add(habitat);
    }

    return { habitats: [...habitats].sort() };
}

// Gets all regions from the database.
async function getRegions() {
    const [rows] = await pool.query(
        'SELECT regionID, region FROM Regions ORDER BY region'
    );

    return rows;
}

// Gets a region name using its ID.
async function getRegionName(regionKey) {
    const regionId = parsePositiveInteger(String(regionKey ?? ''));

    if (!regionId) return '';

    const [rows] = await pool.query(
        'SELECT * FROM Regions WHERE regionID = ?',
        [regionId]
    );

    return rows.length ? rows[0].region : '';
}

// Gets animals for the selected region.
async function setAnimals(region) {
    return animalsAndFacts(region);
}

// Displays login errors.
function renderLoginError(res, error) {
    return res.status(400).render('login.ejs', {
        error,
        success: ''
    });
}

// Displays registration errors.
function renderSignupError(res, error, username = '') {
    return res.status(400).render('newUser.ejs', {
        error,
        username
    });
}

// Checks whether the user is signed in.
function isUserAuthenticated(req, res, next) {
    if (req.session && req.session.authenticated) {
        return next();
    }

    return res.redirect('/login');
}


// PUBLIC ROUTES

// Home page.
app.get('/', (req, res) => {
    res.render('home.ejs', {
        redirect: false,
        logout: false
    });
});

// Login page.
app.get('/login', (req, res) => {
    res.render('login.ejs', {
        error: '',
        success: req.query.created
            ? 'Account created. Please log in.'
            : ''
    });
});

// Process login.
app.post('/login', async (req, res) => {
    const usernameResult = validateUsername(req.body.username);

    const password = typeof req.body.password === 'string'
        ? req.body.password
        : '';

    if (!usernameResult.valid || !password) {
        return renderLoginError(
            res,
            'Enter a valid username and password.'
        );
    }

    const [rows] = await pool.query(
        'SELECT * FROM Accounts WHERE username = ?',
        [usernameResult.value]
    );

    if (
        !rows.length ||
        !(await bcrypt.compare(password, rows[0].password))
    ) {
        return renderLoginError(
            res,
            'Username or password is incorrect.'
        );
    }

    await new Promise((resolve, reject) => {
        req.session.regenerate(error => {
            if (error) reject(error);
            else resolve();
        });
    });

    req.session.authenticated = true;
    req.session.role = 'user';
    req.session.username = usernameResult.value;

    return res.redirect('/regionMap');
});

// Registration page.
app.get('/newUser', (req, res) => {
    res.render('newUser.ejs', {
        error: '',
        username: ''
    });
});

// Create a new account.
app.post('/createUser', async (req, res) => {
    const usernameResult = validateUsername(req.body.username);
    const passwordResult = validatePassword(req.body.password);

    const username = normalizeUsername(req.body.username);

    if (!usernameResult.valid) {
        return renderSignupError(
            res,
            usernameResult.message,
            username
        );
    }

    if (!passwordResult.valid) {
        return renderSignupError(
            res,
            passwordResult.message,
            username
        );
    }

    try {
        const [existing] = await pool.query(
            'SELECT 1 FROM Accounts WHERE username = ? LIMIT 1',
            [usernameResult.value]
        );

        if (existing.length) {
            return renderSignupError(
                res,
                'That username is already taken. Please choose another.',
                usernameResult.value
            );
        }

        const hashedPassword = await bcrypt.hash(
            passwordResult.value,
            12
        );

        await pool.query(
            'INSERT INTO Accounts (username, password) VALUES (?, ?)',
            [usernameResult.value, hashedPassword]
        );

        return res.redirect('/login?created=1');

    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return renderSignupError(
                res,
                'That username is already taken. Please choose another.',
                usernameResult.value
            );
        }

        throw error;
    }
});


// PROTECTED ROUTES

// Region map.
app.get('/regionMap', isUserAuthenticated, async (req, res) => {
    res.render('regionMap.ejs');
});

// Animal list.
app.get('/animalList', isUserAuthenticated, async (req, res) => {
    const region = await getRegionName(req.query.regionKey);

    if (!region) {
        return res.status(404).render('error.ejs', {
            message: 'That region could not be found.'
        });
    }

    const animals = await setAnimals(region);

    res.render('animalList.ejs', {
        animals,
        region,
        diets: getDiets(animals),
        habitats: getHabitats(animals)
    });
});

// Filter animals by diet and habitat.
app.post('/filter', isUserAuthenticated, async (req, res) => {
    const region = typeof req.body.region === 'string'
        ? req.body.region
        : '';

    const diet = typeof req.body.diets === 'string'
        ? req.body.diets
        : '';

    const selectedHabitats = []
        .concat(req.body.habitats || [])
        .filter(value => typeof value === 'string');

    const allAnimals = await setAnimals(region);

    const filteredAnimals = allAnimals.filter(animal => {
        const characteristics = getCharacteristics(animal);

        const matchesDiet = !diet ||
            characteristics.diet === diet;

        const matchesHabitat = !selectedHabitats.length ||
            selectedHabitats.includes(characteristics.habitat);

        return matchesDiet && matchesHabitat;
    });

    res.render('animalList.ejs', {
        animals: filteredAnimals,
        region,
        diets: getDiets(allAnimals),
        habitats: getHabitats(allAnimals)
    });
});

// Refresh the animal list.
app.post('/refreshList', isUserAuthenticated, async (req, res) => {
    const region = typeof req.body.region === 'string'
        ? req.body.region
        : '';

    const animals = await setAnimals(region);

    res.render('animalList.ejs', {
        animals,
        region,
        diets: getDiets(animals),
        habitats: getHabitats(animals)
    });
});

// Add animal page.
app.get('/addAnimal', isUserAuthenticated, async (req, res) => {
    const regions = await getRegions();

    const selectedRegion = parsePositiveInteger(
        String(req.query.regionKey ?? '')
    );

    res.render('addAnimal.ejs', {
        regions,
        selectedRegion,
        error: ''
    });
});

// Add an animal.
app.post('/addAnimal', isUserAuthenticated, async (req, res) => {
    const nameResult = validateAnimalName(req.body.name);
    const imageResult = validateImageUrl(req.body.img);

    const regionId = parsePositiveInteger(
        String(req.body.regionID ?? '')
    );

    const regions = await getRegions();

    if (!nameResult.valid || !imageResult.valid || !regionId) {
        const error = !nameResult.valid
            ? nameResult.message
            : !imageResult.valid
                ? imageResult.message
                : 'Please choose a valid region.';

        return res.status(400).render('addAnimal.ejs', {
            regions,
            selectedRegion: regionId,
            error
        });
    }

    const [regionRows] = await pool.query(
        'SELECT regionID FROM Regions WHERE regionID = ?',
        [regionId]
    );

    if (!regionRows.length) {
        return res.status(400).render('addAnimal.ejs', {
            regions,
            selectedRegion: '',
            error: 'That region does not exist.'
        });
    }

    await pool.query(
        'INSERT INTO Animals (name, regionID, img, likes) VALUES (?, ?, ?, 0)',
        [
            nameResult.value,
            regionId,
            imageResult.value
        ]
    );

    return res.redirect(`/animalList?regionKey=${regionId}`);
});

// Edit animal page.
app.get('/editAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(
        String(req.query.animalKey ?? '')
    );

    if (!animalKey) {
        return res.status(400).render('error.ejs', {
            message: 'Invalid animal.'
        });
    }

    const [rows] = await pool.query(
        'SELECT * FROM Animals WHERE animalKey = ?',
        [animalKey]
    );

    if (!rows.length) {
        return res.status(404).render('error.ejs', {
            message: 'Animal not found.'
        });
    }

    return res.render('editAnimal.ejs', {
        animal: rows[0],
        error: ''
    });
});

// Update an animal.
app.post('/editAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(
        String(req.body.animalKey ?? '')
    );

    const nameResult = validateAnimalName(req.body.name);
    const imageResult = validateImageUrl(req.body.img);

    if (!animalKey) {
        return res.status(400).render('error.ejs', {
            message: 'Invalid animal.'
        });
    }

    const [rows] = await pool.query(
        'SELECT * FROM Animals WHERE animalKey = ?',
        [animalKey]
    );

    if (!rows.length) {
        return res.status(404).render('error.ejs', {
            message: 'Animal not found.'
        });
    }

    if (!nameResult.valid || !imageResult.valid) {
        const error = !nameResult.valid
            ? nameResult.message
            : imageResult.message;

        return res.status(400).render('editAnimal.ejs', {
            animal: {
                ...rows[0],
                name: typeof req.body.name === 'string'
                    ? req.body.name
                    : rows[0].name,
                img: typeof req.body.img === 'string'
                    ? req.body.img
                    : rows[0].img
            },
            error
        });
    }

    await pool.query(
        'UPDATE Animals SET name = ?, img = ? WHERE animalKey = ?',
        [
            nameResult.value,
            imageResult.value,
            animalKey
        ]
    );

    return res.redirect(
        `/animalList?regionKey=${rows[0].regionID}`
    );
});

// Like an animal.
app.post('/likeAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(
        String(req.body.animalKey ?? '')
    );

    if (!animalKey) {
        return res.status(400).json({
            successful: false,
            message: 'Invalid animal.'
        });
    }

    const [result] = await pool.query(
        'UPDATE Animals SET likes = COALESCE(likes, 0) + 1 WHERE animalKey = ?',
        [animalKey]
    );

    if (!result.affectedRows) {
        return res.status(404).json({
            successful: false,
            message: 'Animal not found.'
        });
    }

    return res.json({ successful: true });
});

// Unlike an animal.
app.post('/unlikeAnimal', isUserAuthenticated, async (req, res) => {
    const animalKey = parsePositiveInteger(
        String(req.body.animalKey ?? '')
    );

    if (!animalKey) {
        return res.status(400).json({
            successful: false,
            message: 'Invalid animal.'
        });
    }

    const [result] = await pool.query(
        'UPDATE Animals SET likes = GREATEST(COALESCE(likes, 0) - 1, 0) WHERE animalKey = ?',
        [animalKey]
    );

    if (!result.affectedRows) {
        return res.status(404).json({
            successful: false,
            message: 'Animal not found.'
        });
    }

    return res.json({ successful: true });
});

// Logout.
app.get('/logout', isUserAuthenticated, (req, res, next) => {
    req.session.destroy(error => {
        if (error) return next(error);

        res.clearCookie('connect.sid');

        return res.redirect('/');
    });
});

// Database test page.
app.get('/dbTest', isUserAuthenticated, async (req, res) => {
    await pool.query('SELECT 1');

    res.send('Database connection successful.');
});


// ERROR HANDLING

app.use((req, res) => {
    res.status(404).render('error.ejs', {
        message: 'The page you requested could not be found.'
    });
});

app.use((error, req, res, next) => {
    console.error(
        'Application request failed:',
        error.code,
        error.message
    );

    if (res.headersSent) return next(error);

    return res.status(500).render('error.ejs', {
        message: 'Something went wrong. Please try again later.'
    });
});


// START SERVER

if (process.env.NODE_ENV !== 'test') {
    const port = Number(process.env.PORT) || 3000;

    app.listen(port, () => {
        console.log(`Express server listening on port ${port}`);
    });
}

export {
    app,
    pool,
    getDiets,
    getHabitats,
    getRegionName,
    setAnimals
};
